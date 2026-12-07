import Decimal from 'decimal.js'
import { gridRange, parseMonth, shiftDay, weekStart } from '../calendar'
import type {
  CalendarMonth,
  CardAccount,
  CardTrade,
  DashboardData,
  DataSource,
  DayData,
  FilterOptions,
  Neighbors,
  PeriodCard,
  ReportBy,
  ReportData,
  SharePeriod,
  TradeDetail,
  TradeRow,
  TradeSort,
  TradesPage,
  TradesQuery,
} from '../data/model'
import { ImportRefused } from '../data/model'
import type { Filters } from '../filters'
import { SAMPLE_ACCOUNTS, SAMPLE_TRADES, fillPairsFor, pointsFor } from './generate'
import * as accounts from './accounts'
import * as copyGroups from './copyGroups'
import * as imports from './imports'
import * as journal from './journal'
import * as rules from './rules'
import { report as reportOf } from './reports'
import {
  accountSummaries,
  applyFilters,
  dailyResults,
  equityByDay,
  equityByTrade,
  performanceScore,
  summarize,
} from './stats'

const LAST_DAY = SAMPLE_TRADES.reduce((last, t) => (t.trade_day > last ? t.trade_day : last), '0000-00-00')

function dashboard(filters: Filters): DashboardData {
  const trades = applyFilters(SAMPLE_TRADES, filters, LAST_DAY)
  const summary = summarize(trades)
  const daily = dailyResults(trades)
  return {
    range: daily.length ? { start: daily[0]?.day ?? '', end: daily[daily.length - 1]?.day ?? '' } : null,
    summary,
    equity_by_trade: equityByTrade(trades),
    equity_by_day: equityByDay(daily),
    daily,
    score: performanceScore(summary, daily),
    accounts: accountSummaries(trades),
  }
}

/** The trades the filters keep on the days named by `inRange`: the date range is the caller's, so the preset is ignored. */
function onDays(filters: Filters, inRange: (day: string) => boolean): TradeRow[] {
  return applyFilters(SAMPLE_TRADES.map(journal.withJournal), { ...filters, preset: 'all' }, LAST_DAY).filter((t) =>
    inRange(t.trade_day),
  )
}

function calendar(month: string, filters: Filters): CalendarMonth {
  const trades = onDays(filters, (day) => day.startsWith(`${month}-`))
  const result = { daily: dailyResults(trades), summary: summarize(trades) }
  if (!parseMonth(month)) return { ...result, edges: [], noted: journal.daysWithNotes(month) }
  // The weeks shown run past the month's ends: their days count in the week totals.
  const { start, end } = gridRange(month)
  const inGrid = (day: string) => day >= start && day <= end
  const edges = dailyResults(onDays(filters, (day) => inGrid(day) && !day.startsWith(`${month}-`)))
  return { ...result, edges, noted: journal.daysWithNotesBetween(start, end) }
}

function day(date: string, filters: Filters): DayData {
  const trades = sortTrades(
    onDays(filters, (d) => d === date),
    'date',
  )
  return { summary: summarize(trades), equity_by_trade: equityByTrade(trades), trades, total: trades.length }
}

/** The highest (or lowest) by `value`; the earlier trade on a tie, as the server picks. */
function extreme(trades: readonly TradeRow[], value: (t: TradeRow) => string, best: boolean): CardTrade | null {
  let found: TradeRow | undefined
  for (const trade of trades) {
    const by = new Decimal(value(trade))
    if (!found || (best ? by.gt(value(found)) : by.lt(value(found)))) found = trade
  }
  if (!found) return null
  const { id, symbol, direction, trade_day, entry_at, total_qty, net_pnl } = found
  return { id, symbol, direction, trade_day, entry_at, total_qty, net_pnl, points: pointsFor(found) }
}

/** Each account's part of a card's trades, the best net P&L first, as `api/period_card.py` sorts them. */
function byAccount(trades: readonly TradeRow[]): CardAccount[] {
  const groups = new Map<number, TradeRow[]>()
  for (const t of trades) groups.set(t.account.id, [...(groups.get(t.account.id) ?? []), t])
  return [...groups.values()]
    .map((group) => ({
      name: group[0]?.account.name ?? '',
      trade_count: group.length,
      contracts: group.reduce((total, t) => total + t.total_qty, 0),
      net_pnl: group.reduce((total, t) => total.plus(t.net_pnl), new Decimal(0)).toFixed(2),
      net_points: group.reduce((total, t) => total.plus(pointsFor(t)), new Decimal(0)).toString(),
      trades: group.map((t) => ({
        symbol: t.symbol,
        direction: t.direction,
        entry_at: t.entry_at,
        net_pnl: new Decimal(t.net_pnl).toFixed(2),
      })),
    }))
    .sort(
      (a, b) =>
        new Decimal(b.net_pnl).comparedTo(a.net_pnl) || a.name.toLowerCase().localeCompare(b.name.toLowerCase()),
    )
}

/** A day's or week's share card, as the server builds it (`api/period_card.py`). */
function periodCard(period: SharePeriod, filters: Filters): PeriodCard {
  const end = period.kind === 'day' ? period.start : shiftDay(period.start, 6)
  const trades = [...onDays(filters, (d) => d >= period.start && d <= end)].sort((a, b) =>
    a.exit_at.localeCompare(b.exit_at),
  )
  // Every sample trade counts towards the number, whatever the filters, as on the server.
  const days = new Set(SAMPLE_TRADES.map((t) => (period.kind === 'day' ? t.trade_day : weekStart(t.trade_day))))
  return {
    start: period.start,
    end,
    number: [...days].filter((d) => d <= period.start).length,
    summary: summarize(trades),
    contracts: trades.reduce((total, t) => total + t.total_qty, 0),
    net_points: trades.reduce((total, t) => total.plus(pointsFor(t)), new Decimal(0)).toString(),
    accounts: [...new Set(trades.map((t) => t.account.name))].sort((a, b) =>
      a.toLowerCase().localeCompare(b.toLowerCase()),
    ),
    best: extreme(trades, (t) => t.net_pnl, true),
    worst: extreme(trades, (t) => t.net_pnl, false),
    best_points: extreme(trades, pointsFor, true),
    worst_points: extreme(trades, pointsFor, false),
    by_account: byAccount(trades),
  }
}

function report(by: ReportBy, filters: Filters): ReportData {
  const trades = applyFilters(SAMPLE_TRADES.map(journal.withJournal), filters, LAST_DAY)
  return reportOf(by, trades, new Map(journal.tagCatalog().groups.map((g) => [g.id, g.name])))
}

function compare(a: TradeRow, b: TradeRow, field: string): number {
  switch (field) {
    case 'account':
      return a.account.name.localeCompare(b.account.name)
    case 'symbol':
      return a.symbol.localeCompare(b.symbol)
    case 'direction':
      return a.direction.localeCompare(b.direction)
    case 'qty':
      return a.total_qty - b.total_qty
    case 'hold':
      return a.hold_seconds - b.hold_seconds
    case 'net_pnl':
      return new Decimal(a.net_pnl).comparedTo(b.net_pnl)
    default:
      return a.entry_at < b.entry_at ? -1 : a.entry_at > b.entry_at ? 1 : 0
  }
}

function sortTrades(trades: TradeRow[], sort: TradeSort): TradeRow[] {
  const descending = sort.startsWith('-')
  const field = descending ? sort.slice(1) : sort
  return [...trades].sort((a, b) => (descending ? -1 : 1) * (compare(a, b, field) || a.id - b.id))
}

function matches(trade: TradeRow, q: string): boolean {
  const needle = q.trim().toLowerCase()
  if (!needle) return true
  return [trade.symbol, trade.symbol_root, trade.account.name, ...trade.tags.map((t) => t.name)].some((text) =>
    text.toLowerCase().includes(needle),
  )
}

/** Every trade matching the filters and search, in the requested order. */
function listFor(query: TradesQuery): TradeRow[] {
  const withChanges = SAMPLE_TRADES.map(journal.withJournal)
  const filtered = applyFilters(withChanges, query, LAST_DAY).filter((t) => matches(t, query.q ?? ''))
  return sortTrades(filtered, query.sort)
}

function trades(query: TradesQuery): TradesPage {
  const ordered = listFor(query)
  const start = (Math.max(1, query.page) - 1) * query.per_page
  return {
    items: ordered.slice(start, start + query.per_page),
    total: ordered.length,
    net_pnl: ordered.reduce((total, t) => total.plus(t.net_pnl), new Decimal(0)).toFixed(2),
  }
}

const find = (id: number): TradeRow | undefined => SAMPLE_TRADES.find((t) => t.id === id)

function detail(id: number): TradeDetail | null {
  const trade = find(id)
  if (!trade) return null
  return {
    ...journal.withJournal(trade),
    number: SAMPLE_TRADES.filter((t) => t.id <= trade.id).length, // as the server counts: by id, among this journal's
    points: pointsFor(trade),
    fill_pairs: fillPairsFor(trade),
    notes_html: journal.notesOf(trade),
    screenshots: journal.screenshotsOf(trade),
  }
}

function neighbors(id: number, query: TradesQuery): Neighbors {
  const ids = listFor(query).map((t) => t.id)
  const at = ids.indexOf(id)
  if (at < 0) return { previous: null, next: null }
  return { previous: ids[at - 1] ?? null, next: ids[at + 1] ?? null }
}

/** The trade a write is about, or a refusal that reads like the server's 404. */
function target(id: number): TradeRow {
  const trade = find(id)
  if (!trade) throw new Error('That trade does not exist.')
  return trade
}

function filterOptions(): FilterOptions {
  return {
    firms: [...new Set(SAMPLE_ACCOUNTS.map((a) => a.firm))].sort(),
    symbol_roots: [...new Set(SAMPLE_TRADES.map((t) => t.symbol_root))].sort(),
    accounts: accounts.allAccountRefs(),
    copy_groups: copyGroups.list().map((g) => ({ id: g.id, name: g.name })),
  }
}

export const demoSource: DataSource = {
  label: 'Sample data',
  dashboard: (filters) => Promise.resolve(dashboard(filters)),
  trades: (query) => Promise.resolve(trades(query)),
  filterOptions: () => Promise.resolve(filterOptions()),
  calendar: (month, filters) => Promise.resolve(calendar(month, filters)),
  day: (date, filters) => Promise.resolve(day(date, filters)),
  periodCard: (period, filters) => Promise.resolve(periodCard(period, filters)),
  report: (by, filters) => Promise.resolve(report(by, filters)),
  dayNote: (date) => Promise.resolve(journal.dayNoteOf(date)),
  saveDayNote: (date, html) => run(() => journal.saveDayNote(date, html)),
  trade: (id) => Promise.resolve(detail(id)),
  neighbors: (id, query) => Promise.resolve(neighbors(id, query)),
  tagCatalog: () => Promise.resolve(journal.tagCatalog()),
  saveNotes: (id, html) => run(() => journal.saveNotes(target(id), html)),
  setTradeTag: (id, tagId, on) => run(() => journal.setTradeTag(target(id), tagId, on)),
  createTag: (groupId, name) => run(() => journal.createTag(groupId, name)),
  createGroup: (name) => run(() => (journal.createGroup(name), journal.tagCatalog())),
  renameGroup: (id, name) => run(() => (journal.renameGroup(id, name), journal.tagCatalog())),
  deleteGroup: (id) => run(() => (journal.deleteGroup(id), journal.tagCatalog())),
  editTag: (id, edit) => run(() => (journal.editTag(id, edit), journal.tagCatalog())),
  mergeTag: (id, intoId) => run(() => (journal.mergeTag(id, intoId), journal.tagCatalog())),
  deleteTag: (id) => run(() => (journal.deleteTag(id), journal.tagCatalog())),
  addScreenshots: (id, files) => run(() => journal.addScreenshots(target(id), files)),
  deleteScreenshot: (id, screenshotId) => run(() => journal.deleteScreenshot(target(id), screenshotId)),
  accounts: (_signal, options) =>
    Promise.resolve(options?.includeArchived ? accounts.allAccountRefs() : accounts.activeAccountRefs()),
  previewImport: (accountId, files, platform) => imports.previewImport(accountId, files, platform),
  commitImport: (accountId, files, platform) => imports.commitImport(accountId, files, platform),
  // The sample journal reads Tradovate files only, so it never reaches the all-accounts import.
  matchLogAccounts: () => Promise.reject(new ImportRefused(imports.SIGN_UP_FOR_ROUND_TURN_MONITOR)),
  previewLogBatch: () => Promise.reject(new ImportRefused(imports.SIGN_UP_FOR_ROUND_TURN_MONITOR)),
  commitLogBatch: () => Promise.reject(new ImportRefused(imports.SIGN_UP_FOR_ROUND_TURN_MONITOR)),
  imports: () => Promise.resolve(imports.listImports()),
  undoPreview: (importId) => run(() => imports.undoPreview(importId)),
  undoImport: (importId) => run(() => imports.undoImport(importId)),
  accountOverviews: () => Promise.resolve(accounts.overviews()),
  businessTotals: () => Promise.resolve(accounts.businessTotals()),
  createAccount: (input) => run(() => accounts.createAccount(input)),
  updateAccount: (id, input) => run(() => accounts.updateAccount(id, input)),
  updateRules: (id, input) => run(() => accounts.updateRules(id, input)),
  archiveAccount: (id, input) => run(() => accounts.archiveAccount(id, input)),
  restoreAccount: (id) => run(() => accounts.restoreAccount(id)),
  fees: (id) => run(() => accounts.feesOf(id)),
  setFee: (id, root, rate) => run(() => accounts.setFee(id, root, rate)),
  removeFee: (id, root) => run(() => accounts.removeFee(id, root)),
  ledger: (id) => run(() => accounts.ledgerOf(id)),
  addLedgerEntry: (id, input) => run(() => accounts.addEntry(id, input)),
  deleteLedgerEntry: (id, entryId) => run(() => accounts.deleteEntry(id, entryId)),
  accountsOverview: () => run(() => rules.accountsOverview()),
  dismissPassPrompt: (id) => run(() => accounts.dismissPassPrompt(id)),
  ruleFields: () => Promise.resolve(rules.ruleFields()),
  ruleTemplates: (purchasedOn) => Promise.resolve(rules.ruleTemplates(purchasedOn)),
  ruleTemplate: (templateId) => run(() => rules.ruleTemplate(templateId)),
  ruleSet: (id) => run(() => rules.ruleSetOf(id)),
  saveRuleSet: (id, input) => run(() => rules.saveRuleSet(id, input)),
  payouts: (id) => run(() => rules.payoutsOf(id)),
  addPayout: (id, input) => run(() => rules.addPayout(id, input)),
  copyGroups: () => Promise.resolve(copyGroups.list()),
  createCopyGroup: (input) => run(() => copyGroups.create(input)),
  renameCopyGroup: (id, name) => run(() => copyGroups.rename(id, name)),
  deleteCopyGroup: (id) => run(() => copyGroups.remove(id)),
  addCopyFollower: (id, change) => run(() => copyGroups.addFollower(id, change)),
  removeCopyFollower: (id, change) => run(() => copyGroups.removeFollower(id, change)),
}

/** Runs a write and answers as a promise, so a refusal arrives as a rejection, as it will from the server. */
function run<T>(write: () => T): Promise<T> {
  try {
    return Promise.resolve(write())
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error('The change was refused.'))
  }
}

import Decimal from 'decimal.js'
import { weekLabel } from '../../lib/calendar'
import type { CardAccount, CardTrade, PeriodCard, SharePeriod } from '../../lib/data/model'
import {
  formatAmount,
  formatHourMinute,
  formatLongDay,
  formatPercent,
  formatPnl,
  formatPoints,
  formatZone,
  pnlTone,
} from '../../lib/format'
import {
  cardNumber,
  notesText,
  type Amounts,
  type CardAccountLine,
  type CardContext,
  type CardExtreme,
  type CardLeg,
  type CardModel,
  type CardStyle,
} from './cardModel'

/*
 * What goes on a day's or a week's share card, as strings: like `cardModel` for a trade, a pure function of the numbers,
 * the options picked in the pop-up, the username and the viewer's time zone.
 */

/** What the box under the numbers holds: the best and worst trades, or the result account by account. */
export type Breakdown = 'trades' | 'accounts'

export interface PeriodOptions {
  style: CardStyle
  breakdown: Breakdown
  copied: readonly string[] // the names of the accounts that were copy-traded, put on one line when two or more
  notes: boolean // the day's note; a week has none
  account: boolean
  signature: boolean
  amounts: Amounts // Points only hides dollars and fees; trades and contracts stay
}

const contracts = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'contract' : 'contracts'}`

/** "Mon" from a trading day. A trading day has no time zone, so it is read as UTC. */
const weekday = (day: string) =>
  new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`))

function line(label: string, trade: CardTrade, pointsOnly: boolean, week: boolean, timeZone: string): CardExtreme {
  const time = `${formatHourMinute(trade.entry_at, timeZone)} ${formatZone(timeZone, trade.entry_at)}`
  const points = `${formatPoints(trade.points)} pts`
  return {
    label,
    symbol: trade.symbol,
    direction: trade.direction,
    when: week ? `${weekday(trade.trade_day)} ${time}` : time,
    value: pointsOnly ? points : formatPnl(trade.net_pnl),
    sub: pointsOnly ? contracts(trade.total_qty) : `${points} · ${contracts(trade.total_qty)}`,
    tone: pnlTone(pointsOnly ? trade.points : trade.net_pnl),
  }
}

/** The best and the worst trade, by money or, in Points only, by points: one line when there was only one trade. */
function extremes(card: PeriodCard, pointsOnly: boolean, week: boolean, timeZone: string): CardExtreme[] | null {
  const best = pointsOnly ? card.best_points : card.best
  const worst = pointsOnly ? card.worst_points : card.worst
  if (!best || !worst) return null
  if (card.summary.trade_count === 1) return [line('Only trade', best, pointsOnly, week, timeZone)]
  return [line('Best trade', best, pointsOnly, week, timeZone), line('Worst trade', worst, pointsOnly, week, timeZone)]
}

/** Room for this many account lines, one fewer under a day's note; with more accounts, the last line adds up the rest. */
export const accountRoom = (withNote: boolean) => (withNote ? 3 : 4)

const tradesText = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'trade' : 'trades'}`

/** One line's worth of accounts: one account, the copy-traded ones put together, or the ones past the room. */
interface AccountGroup {
  name: string
  count: number // accounts in it
  trade_count: number
  contracts: number
  net_pnl: string
  net_points: string
}

function groupOf(name: string, accounts: readonly Omit<AccountGroup, 'name'>[]): AccountGroup {
  const sum = (pick: (a: Omit<AccountGroup, 'name'>) => string) =>
    accounts.reduce((total, a) => total.plus(pick(a)), new Decimal(0)).toString()
  return {
    name,
    count: accounts.reduce((n, a) => n + a.count, 0),
    trade_count: accounts.reduce((n, a) => n + a.trade_count, 0),
    contracts: accounts.reduce((n, a) => n + a.contracts, 0),
    net_pnl: sum((a) => a.net_pnl),
    net_points: sum((a) => a.net_points),
  }
}

/**
 * The copy-traded accounts' names, short: what they all start with is said once, "LFF 001, 002, 003" or "Apex 50K #1, #2".
 * The shared start ends at a space, "-", "_" or before a "#", so a name is never cut inside a word or number.
 */
export function copiedName(names: readonly string[]): string {
  const first = names[0] ?? ''
  let shared = first
  for (const name of names) while (!name.startsWith(shared)) shared = shared.slice(0, -1)
  // After a space, "-" or "_"; before a "#", which stays with its number.
  const cut = Math.max(...[' ', '-', '_'].map((c) => shared.lastIndexOf(c) + 1), shared.lastIndexOf('#'))
  if (cut <= 0) return names.join(', ')
  return [first, ...names.slice(1).map((name) => name.slice(cut))].join(', ')
}

const single = (a: CardAccount): AccountGroup => ({ ...a, count: 1 })

function accountLine(g: AccountGroup, pointsOnly: boolean, copied: boolean): CardAccountLine {
  const points = `${formatPoints(g.net_points)} pts`
  const tone = pnlTone(pointsOnly ? g.net_points : g.net_pnl)
  if (!copied) {
    return {
      name: g.name,
      trades: tradesText(g.trade_count),
      value: pointsOnly ? points : formatPnl(g.net_pnl),
      sub: pointsOnly ? contracts(g.contracts) : `${points} · ${contracts(g.contracts)}`,
      tone,
    }
  }
  // Copy-traded accounts: what one account made on average, times how many, and the total underneath.
  const each = (total: string) => new Decimal(total).dividedBy(g.count)
  const perTrades =
    g.trade_count % g.count === 0 ? `${tradesText(g.trade_count / g.count)} each` : tradesText(g.trade_count)
  return {
    name: g.name,
    trades: perTrades,
    value: pointsOnly
      ? `${formatPoints(each(g.net_points).toFixed(2))} pts × ${g.count}`
      : `${formatPnl(each(g.net_pnl).toFixed(2))} × ${g.count}`,
    sub: `${pointsOnly ? points : formatPnl(g.net_pnl)} in all · ${contracts(g.contracts)}`,
    tone,
  }
}

/**
 * Each account's result, the best first (by points in Points only). The accounts picked as copy-traded (two or more)
 * share one line, as one account's average times how many. Past the room, the rest are added up on the last line.
 */
function accountLines(
  card: PeriodCard,
  pointsOnly: boolean,
  room: number,
  copiedNames: readonly string[],
): CardAccountLine[] | null {
  if (card.by_account.length === 0) return null
  const copied = card.by_account.filter((a) => copiedNames.includes(a.name))
  const grouped = copied.length >= 2
  const groups: { group: AccountGroup; copied: boolean }[] = [
    ...(grouped ? [{ group: groupOf(copiedName(copied.map((a) => a.name)), copied.map(single)), copied: true }] : []),
    ...card.by_account.filter((a) => !grouped || !copied.includes(a)).map((a) => ({ group: single(a), copied: false })),
  ]
  const key = (g: AccountGroup) => new Decimal(pointsOnly ? g.net_points : g.net_pnl)
  // The server sends the accounts best first; a stable sort keeps its order on a tie.
  const sorted = [...groups].sort((a, b) => key(b.group).comparedTo(key(a.group)))
  if (sorted.length <= room) return sorted.map((g) => accountLine(g.group, pointsOnly, g.copied))
  const rest = sorted.slice(room - 1).map((g) => g.group)
  const folded = groupOf('', rest)
  return [
    ...sorted.slice(0, room - 1).map((g) => accountLine(g.group, pointsOnly, g.copied)),
    accountLine({ ...folded, name: `${folded.count} more accounts` }, pointsOnly, false),
  ]
}

function accountsText(names: readonly string[]): string {
  if (names.length === 0) return ''
  return names.length === 1 ? (names[0] ?? '') : `${names.length} accounts`
}

/** Copy-traded entries this close together (same contract, same side, other accounts) are one trade taken. */
export const COPY_WINDOW_MS = 10_000

interface TradesTaken {
  count: number
  wins: number
  losses: number
}

/**
 * The trades the person took, when two or more accounts were copy-traded: a trade copied across those accounts counts
 * once, as a win or a loss by its copies' net P&L added up. Null when nothing is put together.
 */
export function tradesTaken(card: PeriodCard, copiedNames: readonly string[]): TradesTaken | null {
  const copied = card.by_account.filter((a) => copiedNames.includes(a.name))
  if (copied.length < 2) return null
  const entries = copied
    .flatMap((a) => a.trades.map((t) => ({ ...t, account: a.name, at: Date.parse(t.entry_at) })))
    .sort((a, b) => a.at - b.at)
  const groups: { first: (typeof entries)[number]; accounts: Set<string>; net: Decimal }[] = []
  for (const e of entries) {
    const group = groups.find(
      (g) =>
        g.first.symbol === e.symbol &&
        g.first.direction === e.direction &&
        !g.accounts.has(e.account) &&
        e.at - g.first.at <= COPY_WINDOW_MS,
    )
    if (group) {
      group.accounts.add(e.account)
      group.net = group.net.plus(e.net_pnl)
    } else groups.push({ first: e, accounts: new Set([e.account]), net: new Decimal(e.net_pnl) })
  }
  const tone = (v: Decimal) => (v.isPositive() && !v.isZero() ? 1 : v.isNegative() && !v.isZero() ? -1 : 0)
  const count = (list: Decimal[], sign: number) => list.filter((v) => tone(v) === sign).length
  const each = entries.map((e) => new Decimal(e.net_pnl))
  const taken = groups.map((g) => g.net)
  const s = card.summary
  return {
    count: s.trade_count - entries.length + groups.length,
    wins: s.win_count - count(each, 1) + count(taken, 1),
    losses: s.loss_count - count(each, -1) + count(taken, -1),
  }
}

export function periodCardModel(
  card: PeriodCard,
  period: SharePeriod,
  options: PeriodOptions,
  { username, timeZone }: CardContext,
  noteHtml = '',
): CardModel {
  const week = period.kind === 'week'
  const pointsOnly = options.amounts === 'points'
  const s = card.summary
  const result = pointsOnly ? `${formatPoints(card.net_points)} pts` : formatPnl(s.net_pnl)

  // With copy-traded accounts put together, a copied trade counts once in the trades and the win rate.
  const taken = (options.breakdown === 'accounts' ? tradesTaken(card, options.copied) : null) ?? {
    count: s.trade_count,
    wins: s.win_count,
    losses: s.loss_count,
  }
  const decided = taken.wins + taken.losses
  const trades: CardLeg = {
    label: 'Trades',
    value: taken.count.toLocaleString('en-US'),
    sub: `${taken.wins} W · ${taken.losses} L`,
  }
  const size: CardLeg = { label: 'Contracts', value: card.contracts.toLocaleString('en-US'), sub: '' }
  const points: CardLeg = { label: 'Net points', value: formatPoints(card.net_points), sub: 'per contract' }
  const winRate: CardLeg = {
    label: 'Win rate',
    value: decided === 0 ? '—' : formatPercent(taken.wins / decided, 0),
    sub: '',
  }
  const days: CardLeg = {
    label: 'Days',
    value: String(s.trading_days),
    sub: `${s.winning_days} up · ${s.losing_days} down`,
  }
  // In Points only the net points are the result, so their place goes to the win rate (a day has room for both).
  const legs = week
    ? [days, trades, size, pointsOnly ? winRate : points]
    : pointsOnly
      ? [trades, size, winRate]
      : [trades, size, points, winRate]

  const number = cardNumber(card.number)
  const notes = !week && options.notes ? notesText(noteHtml) : ''
  return {
    kind: period.kind,
    style: options.style,
    number,
    sealText: `ROUNDTURN · TRADING ${week ? 'WEEK' : 'DAY'} · No. ${number} ·`,
    title: options.style === 'holo' ? `Journaled ${period.kind}` : `Certificate of the ${week ? 'Week' : 'Day'}`,
    heading: week ? weekLabel(card.start) : formatLongDay(card.start),
    direction: null,
    meta: options.account ? accountsText(card.accounts) : '',
    tone: pnlTone(pointsOnly ? card.net_points : s.net_pnl),
    resultLabel: pointsOnly ? 'Net points' : 'Net P&L',
    result,
    resultLong: result.length > 10,
    sub: pointsOnly ? 'per contract, added up' : `Gross ${formatPnl(s.gross_pnl)} · Fees ${formatAmount(s.fees)}`,
    legs,
    extremes: options.breakdown === 'trades' ? extremes(card, pointsOnly, week, timeZone) : null,
    accounts:
      options.breakdown === 'accounts'
        ? accountLines(card, pointsOnly, accountRoom(notes !== ''), options.copied)
        : null,
    pointsOnly,
    shot: false,
    notes: notes === '' ? null : notes,
    tags: null,
    signature: options.signature && username ? username : null,
  }
}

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

function accountLine(name: string, a: Omit<CardAccount, 'name'>, pointsOnly: boolean): CardAccountLine {
  const points = `${formatPoints(a.net_points)} pts`
  return {
    name,
    trades: tradesText(a.trade_count),
    value: pointsOnly ? points : formatPnl(a.net_pnl),
    sub: pointsOnly ? contracts(a.contracts) : `${points} · ${contracts(a.contracts)}`,
    tone: pnlTone(pointsOnly ? a.net_points : a.net_pnl),
  }
}

/** Each account's result, the best first (by points in Points only); past the room, the rest as one line. */
function accountLines(card: PeriodCard, pointsOnly: boolean, room: number): CardAccountLine[] | null {
  if (card.by_account.length === 0) return null
  const sorted = pointsOnly
    ? [...card.by_account].sort((a, b) => new Decimal(b.net_points).comparedTo(a.net_points))
    : card.by_account
  if (sorted.length <= room) return sorted.map((a) => accountLine(a.name, a, pointsOnly))
  const shown = sorted.slice(0, room - 1)
  const rest = sorted.slice(room - 1)
  const sum = (pick: (a: CardAccount) => string) =>
    rest.reduce((total, a) => total.plus(pick(a)), new Decimal(0)).toString()
  const folded = {
    trade_count: rest.reduce((n, a) => n + a.trade_count, 0),
    contracts: rest.reduce((n, a) => n + a.contracts, 0),
    net_pnl: sum((a) => a.net_pnl),
    net_points: sum((a) => a.net_points),
  }
  return [
    ...shown.map((a) => accountLine(a.name, a, pointsOnly)),
    accountLine(`${rest.length} more accounts`, folded, pointsOnly),
  ]
}

function accountsText(names: readonly string[]): string {
  if (names.length === 0) return ''
  return names.length === 1 ? (names[0] ?? '') : `${names.length} accounts`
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

  const trades: CardLeg = {
    label: 'Trades',
    value: s.trade_count.toLocaleString('en-US'),
    sub: `${s.win_count} W · ${s.loss_count} L`,
  }
  const size: CardLeg = { label: 'Contracts', value: card.contracts.toLocaleString('en-US'), sub: '' }
  const points: CardLeg = { label: 'Net points', value: formatPoints(card.net_points), sub: 'per contract' }
  const winRate: CardLeg = {
    label: 'Win rate',
    value: s.win_rate === null ? '—' : formatPercent(s.win_rate, 0),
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
    accounts: options.breakdown === 'accounts' ? accountLines(card, pointsOnly, accountRoom(notes !== '')) : null,
    pointsOnly,
    shot: false,
    notes: notes === '' ? null : notes,
    tags: null,
    signature: options.signature && username ? username : null,
  }
}

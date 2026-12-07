import { describe, expect, it } from 'vitest'
import type { CardTrade, PeriodCard, SummaryStats } from '../../lib/data/model'
import { copiedName, periodCardModel, tradesTaken, type PeriodOptions } from './periodModel'

const MINUS = '−'

const SUMMARY: SummaryStats = {
  trade_count: 6,
  account_count: 2,
  win_count: 4,
  loss_count: 2,
  breakeven_count: 0,
  gross_pnl: '1831.00',
  fees: '25.62',
  net_pnl: '1805.38',
  total_won: '2300.00',
  total_lost: '-494.62',
  win_rate: 4 / 6,
  profit_factor: null,
  avg_win: null,
  avg_loss: null,
  win_loss_ratio: null,
  expectancy: null,
  largest_win: '1215.00',
  largest_loss: '-434.40',
  trading_days: 1,
  winning_days: 1,
  losing_days: 0,
  max_drawdown: '434.40',
}

const trade = (id: number, change: Partial<CardTrade>): CardTrade => ({
  id,
  symbol: 'NQZ6',
  direction: 'long',
  trade_day: '2026-11-13',
  entry_at: '2026-11-13T14:42:18Z', // 09:42 in New York
  total_qty: 2,
  net_pnl: '0.00',
  points: '0',
  ...change,
})

const DAY: PeriodCard = {
  start: '2026-11-13',
  end: '2026-11-13',
  number: 57,
  summary: SUMMARY,
  contracts: 14,
  net_points: '29.85',
  accounts: ['Apex 150K', 'Lucid 100K'],
  best: trade(1, { symbol: 'GCZ6', direction: 'short', net_pnl: '1215.00', points: '6.1' }),
  worst: trade(2, { net_pnl: '-434.40', points: '-10.75', entry_at: '2026-11-13T16:02:00Z' }),
  best_points: trade(3, { net_pnl: '580.00', points: '14.5', total_qty: 1 }),
  worst_points: trade(2, { net_pnl: '-434.40', points: '-10.75', entry_at: '2026-11-13T16:02:00Z' }),
  by_account: [
    { name: 'Lucid 100K', trade_count: 4, contracts: 9, net_pnl: '1400.00', net_points: '12.25', trades: [] },
    { name: 'Apex 150K', trade_count: 2, contracts: 5, net_pnl: '405.38', net_points: '17.6', trades: [] },
  ],
}

const WEEK: PeriodCard = {
  ...DAY,
  start: '2026-11-29',
  end: '2026-12-05',
  number: 12,
  summary: { ...SUMMARY, trading_days: 4, winning_days: 3, losing_days: 1 },
  best: trade(1, { trade_day: '2026-12-02', entry_at: '2026-12-02T14:42:18Z', net_pnl: '1215.00', points: '6.1' }),
}

const ALL_ON: PeriodOptions = {
  style: 'gold',
  breakdown: 'trades',
  notes: true,
  account: true,
  signature: true,
  amounts: 'dollars',
  copied: [],
}
const ctx = { username: 'Trader_Joe', timeZone: 'America/New_York' }
const day = { kind: 'day', start: '2026-11-13' } as const
const week = { kind: 'week', start: '2026-11-29' } as const

describe('a day’s card', () => {
  it('heads the card with the day and the accounts, with no side, and the net result in dollars', () => {
    const card = periodCardModel(DAY, day, ALL_ON, ctx)
    expect(card.kind).toBe('day')
    expect(card.heading).toBe('Fri, Nov 13, 2026')
    expect(card.direction).toBeNull()
    expect(card.meta).toBe('2 accounts')
    expect([card.resultLabel, card.result, card.sub]).toEqual([
      'Net P&L',
      '+$1,805.38',
      'Gross +$1,831.00 · Fees $25.62',
    ])
    expect(card.tone).toBe('pos')
  })

  it('lists the trades, the contracts, the net points and the win rate', () => {
    expect(periodCardModel(DAY, day, ALL_ON, ctx).legs).toEqual([
      { label: 'Trades', value: '6', sub: '4 W · 2 L' },
      { label: 'Contracts', value: '14', sub: '' },
      { label: 'Net points', value: '+29.85', sub: 'per contract' },
      { label: 'Win rate', value: '67%', sub: '' },
    ])
  })

  it('names the best and the worst trade by money, with their time, points and size', () => {
    expect(periodCardModel(DAY, day, ALL_ON, ctx).extremes).toEqual([
      {
        label: 'Best trade',
        symbol: 'GCZ6',
        direction: 'short',
        when: '09:42 ET',
        value: '+$1,215.00',
        sub: '+6.10 pts · 2 contracts',
        tone: 'pos',
      },
      {
        label: 'Worst trade',
        symbol: 'NQZ6',
        direction: 'long',
        when: '11:02 ET',
        value: `${MINUS}$434.40`,
        sub: `${MINUS}10.75 pts · 2 contracts`,
        tone: 'neg',
      },
    ])
  })

  it('in Points only, makes the net points the result, ranks the trades by points and keeps the contracts', () => {
    const card = periodCardModel(DAY, day, { ...ALL_ON, amounts: 'points' }, ctx)
    expect([card.resultLabel, card.result, card.sub]).toEqual(['Net points', '+29.85 pts', 'per contract, added up'])
    expect(card.legs.map((leg) => leg.label)).toEqual(['Trades', 'Contracts', 'Win rate'])
    expect(card.extremes?.map((x) => [x.label, x.value, x.sub])).toEqual([
      ['Best trade', '+14.50 pts', '1 contract'],
      ['Worst trade', `${MINUS}10.75 pts`, '2 contracts'],
    ])
    expect(JSON.stringify(card)).not.toContain('$')
    expect(JSON.stringify(card)).not.toContain('Fees')
  })

  it('takes its colour from the figure it shows', () => {
    // Down in money after fees, up in points: the foil follows what the card says.
    const feesDay = { ...DAY, summary: { ...SUMMARY, net_pnl: '-6.40' }, net_points: '0.5', trades: [] }
    expect(periodCardModel(feesDay, day, ALL_ON, ctx).tone).toBe('neg')
    expect(periodCardModel(feesDay, day, { ...ALL_ON, amounts: 'points' }, ctx).tone).toBe('pos')
  })

  it('has one line for a day with a single trade', () => {
    const single = { ...DAY, summary: { ...SUMMARY, trade_count: 1 }, worst: DAY.best, worst_points: DAY.best }
    const lines = periodCardModel(single, day, ALL_ON, ctx).extremes
    expect(lines?.map((x) => [x.label, x.symbol])).toEqual([['Only trade', 'GCZ6']])
  })

  it('numbers and titles the card as a trading day', () => {
    const card = periodCardModel(DAY, day, ALL_ON, ctx)
    expect(card.number).toBe('00057')
    expect(card.sealText).toBe('ROUNDTURN · TRADING DAY · No. 00057 ·')
    expect(card.title).toBe('Certificate of the Day')
    expect(periodCardModel(DAY, day, { ...ALL_ON, style: 'holo' }, ctx).title).toBe('Journaled day')
  })

  it('shows the day’s note, the account name and the signature only when switched on', () => {
    const one = { ...DAY, accounts: ['Apex 150K'] }
    const on = periodCardModel(one, day, ALL_ON, ctx, '<p>Waited for the <b>open</b>.</p><p>Stopped at two losses.</p>')
    expect([on.notes, on.meta, on.signature]).toEqual([
      'Waited for the open. Stopped at two losses.',
      'Apex 150K',
      'Trader_Joe',
    ])
    const off = periodCardModel(
      one,
      day,
      { ...ALL_ON, notes: false, account: false, signature: false },
      ctx,
      '<p>x</p>',
    )
    expect([off.notes, off.meta, off.signature]).toEqual([null, '', null])
    expect(periodCardModel(one, day, ALL_ON, { ...ctx, username: null }).signature).toBeNull()
    expect(periodCardModel(one, day, ALL_ON, ctx, '').notes).toBeNull()
  })

  it('has no screenshot and no tags', () => {
    const card = periodCardModel(DAY, day, ALL_ON, ctx)
    expect([card.shot, card.tags]).toEqual([false, null])
  })
})

describe('a week’s card', () => {
  it('heads the card with the week, Sunday to Saturday, and titles and numbers it as a week', () => {
    const card = periodCardModel(WEEK, week, ALL_ON, ctx)
    expect(card.kind).toBe('week')
    expect(card.heading).toBe('Nov 29 – Dec 5, 2026')
    expect(card.title).toBe('Certificate of the Week')
    expect(periodCardModel(WEEK, week, { ...ALL_ON, style: 'holo' }, ctx).title).toBe('Journaled week')
    expect(card.sealText).toBe('ROUNDTURN · TRADING WEEK · No. 00012 ·')
  })

  it('starts with the days it traded, then the trades, the contracts and the net points', () => {
    expect(periodCardModel(WEEK, week, ALL_ON, ctx).legs).toEqual([
      { label: 'Days', value: '4', sub: '3 up · 1 down' },
      { label: 'Trades', value: '6', sub: '4 W · 2 L' },
      { label: 'Contracts', value: '14', sub: '' },
      { label: 'Net points', value: '+29.85', sub: 'per contract' },
    ])
    const points = periodCardModel(WEEK, week, { ...ALL_ON, amounts: 'points' }, ctx)
    expect(points.legs.map((leg) => leg.label)).toEqual(['Days', 'Trades', 'Contracts', 'Win rate'])
  })

  it('names the weekday of the best and the worst trade', () => {
    const lines = periodCardModel(WEEK, week, ALL_ON, ctx).extremes
    expect(lines?.map((x) => x.when)).toEqual(['Wed 09:42 ET', 'Fri 11:02 ET'])
  })

  it('never carries a note, even one passed in', () => {
    expect(periodCardModel(WEEK, week, ALL_ON, ctx, '<p>Not for a week</p>').notes).toBeNull()
  })
})

describe('the account by account breakdown', () => {
  const byAccount = { ...ALL_ON, breakdown: 'accounts' } as const

  it('takes the place of the best and worst trades, one line per account, best first', () => {
    const card = periodCardModel(DAY, day, byAccount, ctx)
    expect(card.extremes).toBeNull()
    expect(card.accounts).toEqual([
      { name: 'Lucid 100K', trades: '4 trades', value: '+$1,400.00', sub: '+12.25 pts · 9 contracts', tone: 'pos' },
      { name: 'Apex 150K', trades: '2 trades', value: '+$405.38', sub: '+17.60 pts · 5 contracts', tone: 'pos' },
    ])
    expect(periodCardModel(DAY, day, ALL_ON, ctx).accounts).toBeNull()
  })

  it('in Points only, ranks the accounts by points and shows no dollars', () => {
    const card = periodCardModel(DAY, day, { ...byAccount, amounts: 'points' }, ctx)
    expect(card.accounts?.map((a) => [a.name, a.value, a.sub])).toEqual([
      ['Apex 150K', '+17.60 pts', '5 contracts'],
      ['Lucid 100K', '+12.25 pts', '9 contracts'],
    ])
    expect(JSON.stringify(card)).not.toContain('$')
  })

  it('has one line less under a day note', () => {
    const many = {
      ...DAY,
      by_account: ['A', 'B', 'C', 'D'].map((name) => ({
        name,
        trade_count: 1,
        contracts: 1,
        net_pnl: '10.00',
        net_points: '1',
        trades: [],
      })),
    }
    expect(periodCardModel(many, day, byAccount, ctx).accounts).toHaveLength(4)
    const lines = periodCardModel(many, day, byAccount, ctx, '<p>Patient day.</p>').accounts
    expect(lines?.map((a) => a.name)).toEqual(['A', 'B', '2 more accounts'])
  })

  it('folds the accounts past the room into one line that adds them up', () => {
    const many = {
      ...DAY,
      by_account: [
        { name: 'LFF 001', trade_count: 1, contracts: 1, net_pnl: '300.00', net_points: '3', trades: [] },
        { name: 'LFF 002', trade_count: 1, contracts: 1, net_pnl: '200.00', net_points: '2', trades: [] },
        { name: 'LFF 003', trade_count: 1, contracts: 1, net_pnl: '100.00', net_points: '1', trades: [] },
        { name: 'LFF 004', trade_count: 2, contracts: 3, net_pnl: '50.00', net_points: '0.5', trades: [] },
        { name: 'LFF 005', trade_count: 1, contracts: 1, net_pnl: '-80.00', net_points: '-1', trades: [] },
      ],
    }
    const lines = periodCardModel(many, day, byAccount, ctx).accounts
    expect(lines?.map((a) => [a.name, a.trades, a.value, a.tone])).toEqual([
      ['LFF 001', '1 trade', '+$300.00', 'pos'],
      ['LFF 002', '1 trade', '+$200.00', 'pos'],
      ['LFF 003', '1 trade', '+$100.00', 'pos'],
      ['2 more accounts', '3 trades', `${MINUS}$30.00`, 'neg'],
    ])
  })
})

describe('copy-traded accounts', () => {
  const COPIED = {
    ...DAY,
    by_account: [
      { name: 'Apex 50K', trade_count: 1, contracts: 1, net_pnl: '150.00', net_points: '3', trades: [] },
      { name: 'LFF 001', trade_count: 2, contracts: 2, net_pnl: '-498.00', net_points: '-10', trades: [] },
      { name: 'LFF 002', trade_count: 2, contracts: 2, net_pnl: '-500.00', net_points: '-10', trades: [] },
      { name: 'LFF 003', trade_count: 2, contracts: 2, net_pnl: '-502.00', net_points: '-10', trades: [] },
    ],
  }
  const picked = { ...ALL_ON, breakdown: 'accounts', copied: ['LFF 001', 'LFF 002', 'LFF 003'] } as const

  it('share one line: one account’s average times how many, with the total underneath', () => {
    expect(periodCardModel(COPIED, day, picked, ctx).accounts).toEqual([
      { name: 'Apex 50K', trades: '1 trade', value: '+$150.00', sub: '+3.00 pts · 1 contract', tone: 'pos' },
      {
        name: 'LFF 001, 002, 003',
        trades: '2 trades each',
        value: `${MINUS}$500.00 × 3`,
        sub: `${MINUS}$1,500.00 in all · 6 contracts`,
        tone: 'neg',
      },
    ])
  })

  it('in Points only, average the points', () => {
    const line = periodCardModel(COPIED, day, { ...picked, amounts: 'points' }, ctx).accounts?.[1]
    expect([line?.value, line?.sub]).toEqual([`${MINUS}10.00 pts × 3`, `${MINUS}30.00 pts in all · 6 contracts`])
  })

  it('need two or more picked on this card to be put together', () => {
    const one = periodCardModel(COPIED, day, { ...picked, copied: ['LFF 001', 'Gone 99'] }, ctx).accounts
    expect(one?.map((a) => a.name)).toEqual(['Apex 50K', 'LFF 001', 'LFF 002', 'LFF 003'])
  })

  it('count as one line, so they make room for the others', () => {
    const many = {
      ...COPIED,
      by_account: [
        ...COPIED.by_account,
        { name: 'Topstep 1', trade_count: 1, contracts: 1, net_pnl: '20.00', net_points: '1', trades: [] },
        { name: 'Topstep 2', trade_count: 1, contracts: 1, net_pnl: '10.00', net_points: '0.5', trades: [] },
      ],
    }
    expect(periodCardModel(many, day, picked, ctx).accounts?.map((a) => a.name)).toEqual([
      'Apex 50K',
      'Topstep 1',
      'Topstep 2',
      'LFF 001, 002, 003',
    ])
  })
})

describe('a copy-traded line’s name', () => {
  it('says once what the names start with, cutting only at a space, "#", "-" or "_"', () => {
    expect(copiedName(['LFF 001', 'LFF 002', 'LFF 003'])).toBe('LFF 001, 002, 003')
    expect(copiedName(['Apex 50K #1', 'Apex 50K #2'])).toBe('Apex 50K #1, #2')
    expect(copiedName(['LFF-0011', 'LFF-0012'])).toBe('LFF-0011, 0012')
    expect(copiedName(['Apex 07', 'Lucid 01'])).toBe('Apex 07, Lucid 01')
    expect(copiedName(['Acct1', 'Acct2'])).toBe('Acct1, Acct2')
  })
})

describe('trades copied across the picked accounts', () => {
  const at = (seconds: number) => new Date(Date.UTC(2026, 10, 13, 14, 30, seconds)).toISOString()
  const t = (net: string, seconds: number, symbol = 'NQZ6') => ({
    symbol,
    direction: 'long' as const,
    entry_at: at(seconds),
    net_pnl: net,
  })
  const acct = (name: string, trades: ReturnType<typeof t>[]) => ({
    name,
    trade_count: trades.length,
    contracts: trades.length,
    net_pnl: '0.00',
    net_points: '0',
    trades,
  })
  // One trade on Apex, a win; one losing trade copied across five LFF accounts, filled up to 3 seconds apart.
  const COPIES = {
    ...DAY,
    summary: { ...SUMMARY, trade_count: 6, win_count: 1, loss_count: 5, breakeven_count: 0, win_rate: 1 / 6 },
    by_account: [
      acct('Apex 50K', [t('300.00', 50)]),
      ...[1, 2, 3, 4, 5].map((n) => acct(`LFF 00${n}`, [t('-500.00', n % 3)])),
    ],
  }
  const lff = ['LFF 001', 'LFF 002', 'LFF 003', 'LFF 004', 'LFF 005']

  it('count once: two trades taken, one won, a 50% win rate', () => {
    expect(tradesTaken(COPIES, lff)).toEqual({ count: 2, wins: 1, losses: 1 })
    const card = periodCardModel(COPIES, day, { ...ALL_ON, breakdown: 'accounts', copied: lff }, ctx)
    expect(card.legs.find((l) => l.label === 'Trades')).toEqual({ label: 'Trades', value: '2', sub: '1 W · 1 L' })
    expect(card.legs.find((l) => l.label === 'Win rate')?.value).toBe('50%')
  })

  it('count every copy when nothing is put together, or in the best and worst trade breakdown', () => {
    expect(tradesTaken(COPIES, ['LFF 001'])).toBeNull()
    const trades = { ...ALL_ON, copied: lff }
    expect(periodCardModel(COPIES, day, trades, ctx).legs.find((l) => l.label === 'Trades')?.value).toBe('6')
  })

  it('keep apart entries in another contract, more than 10 seconds apart, or two on one account', () => {
    const apart = {
      ...COPIES,
      by_account: [
        acct('A', [t('10.00', 0), t('10.00', 2)]), // two of A's own trades: never one copy
        acct('B', [t('10.00', 1, 'ESZ6'), t('-10.00', 15)]), // another contract; 15 s after A's first
      ],
      summary: { ...SUMMARY, trade_count: 4, win_count: 3, loss_count: 1 },
    }
    expect(tradesTaken(apart, ['A', 'B'])).toEqual({ count: 4, wins: 3, losses: 1 })
  })

  it('judge a copied trade by its copies added up', () => {
    const mixed = {
      ...COPIES,
      summary: { ...SUMMARY, trade_count: 2, win_count: 1, loss_count: 1 },
      by_account: [acct('A', [t('25.00', 0)]), acct('B', [t('-5.00', 1)])],
    }
    expect(tradesTaken(mixed, ['A', 'B'])).toEqual({ count: 1, wins: 1, losses: 0 })
  })
})

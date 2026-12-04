import { describe, expect, it } from 'vitest'
import {
  buildWeeks,
  dayLabel,
  extremeDay,
  gridRange,
  isDay,
  largestDay,
  monthLabel,
  monthOf,
  monthRange,
  parseMonth,
  shade,
  shiftDay,
  shiftMonth,
  weekLabel,
  type CalendarWeek,
  weekStart,
} from './calendar'

const day = (date: string, net: string, count = 1) => ({ day: date, net_pnl: net, trade_count: count })

describe('months', () => {
  it('keeps a month between 2000 and 2100 and drops anything else', () => {
    for (const ok of ['2000-01', '2024-02', '2026-09', '2100-12']) expect(parseMonth(ok)).toBe(ok)
    for (const bad of [
      '1999-12',
      '2101-01',
      '2024-13',
      '2024-00',
      '2024-1',
      '2024-01-05',
      '24-01',
      '',
      'abc',
      5,
      null,
      undefined,
    ]) {
      expect(parseMonth(bad)).toBeUndefined()
    }
  })

  it('moves by months across a year, both ways', () => {
    expect(shiftMonth('2026-09', 1)).toBe('2026-10')
    expect(shiftMonth('2026-12', 1)).toBe('2027-01')
    expect(shiftMonth('2026-01', -1)).toBe('2025-12')
    expect(shiftMonth('2026-03', 12)).toBe('2027-03')
    expect(shiftMonth('2026-03', -12)).toBe('2025-03')
    expect(shiftMonth('2026-03', 0)).toBe('2026-03')
  })

  it('gives the first and last day of a month, leap years and short months included', () => {
    expect(monthRange('2024-02')).toEqual({ start: '2024-02-01', end: '2024-02-29' })
    expect(monthRange('2023-02')).toEqual({ start: '2023-02-01', end: '2023-02-28' })
    expect(monthRange('2026-04')).toEqual({ start: '2026-04-01', end: '2026-04-30' })
    expect(monthRange('2026-12')).toEqual({ start: '2026-12-01', end: '2026-12-31' })
    expect(monthRange('2100-12')).toEqual({ start: '2100-12-01', end: '2100-12-31' })
  })

  it('names a month and takes the month out of a day', () => {
    expect(monthLabel('2026-09')).toBe('September 2026')
    expect(monthLabel('2024-02')).toBe('February 2024')
    expect(monthOf('2026-09-08')).toBe('2026-09')
  })
})

describe('days', () => {
  it('knows a real day from one that rolls over, and the edges of the range', () => {
    for (const ok of ['2024-01-05', '2024-02-29', '2000-01-01', '2100-12-31', '2026-12-31'])
      expect(isDay(ok)).toBe(true)
    for (const bad of [
      '2023-02-29',
      '2024-02-30',
      '2024-04-31',
      '2024-13-01',
      '2024-00-10',
      '2024-01-00',
      '1999-12-31',
      '2101-01-01',
      '2024-1-5',
      '2024-01-05T00:00',
      '',
      5,
      null,
    ]) {
      expect(isDay(bad)).toBe(false)
    }
  })

  it('names a day in full', () => {
    expect(dayLabel('2024-01-05')).toBe('Friday, January 5, 2024')
    expect(dayLabel('2026-09-08')).toBe('Tuesday, September 8, 2026')
  })

  it('moves by days across a month, a year and a leap day', () => {
    expect(shiftDay('2026-09-30', 1)).toBe('2026-10-01')
    expect(shiftDay('2026-01-01', -1)).toBe('2025-12-31')
    expect(shiftDay('2024-02-28', 1)).toBe('2024-02-29')
    expect(shiftDay('2023-02-28', 1)).toBe('2023-03-01')
    expect(shiftDay('2026-09-08', 0)).toBe('2026-09-08')
    expect(shiftDay('2026-09-08', 7)).toBe('2026-09-15')
  })
})

describe('the weeks of a month', () => {
  const numbers = (week: CalendarWeek | undefined) => week?.cells.map((c) => c.number)
  const outside = (week: CalendarWeek | undefined) => week?.cells.map((c) => c.outside)

  it('starts on Sunday: a month that begins on one has nothing from the month before', () => {
    const weeks = buildWeeks('2023-01', [], []) // 1 January 2023 was a Sunday
    expect(weeks).toHaveLength(5)
    expect(numbers(weeks[0])).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(outside(weeks[0])).toEqual([false, false, false, false, false, false, false])
    expect(numbers(weeks[4])).toEqual([29, 30, 31, 1, 2, 3, 4]) // February's first days fill the week
    expect(outside(weeks[4])).toEqual([false, false, false, true, true, true, true])
    expect(weeks[4]?.cells[3]?.day).toBe('2023-02-01')
  })

  it('fills the days before the 1st from the month before: September 2026 begins on a Tuesday', () => {
    const [first] = buildWeeks('2026-09', [], [])
    expect(first?.cells[0]).toMatchObject({ day: '2026-08-30', outside: true })
    expect(first?.cells[1]).toMatchObject({ day: '2026-08-31', outside: true })
    expect(first?.cells[2]).toMatchObject({ day: '2026-09-01', outside: false })
    expect(numbers(first)).toEqual([30, 31, 1, 2, 3, 4, 5])
  })

  it('puts a Monday start in the second column', () => {
    const [first] = buildWeeks('2024-01', [], []) // 1 January 2024 was a Monday
    expect(numbers(first)).toEqual([31, 1, 2, 3, 4, 5, 6])
    expect(first?.cells[0]?.day).toBe('2023-12-31') // across the new year
  })

  it('puts a Saturday start in the last column, and can need six weeks', () => {
    const weeks = buildWeeks('2026-08', [], []) // 1 August 2026 is a Saturday
    expect(weeks).toHaveLength(6)
    expect(numbers(weeks[0])).toEqual([26, 27, 28, 29, 30, 31, 1])
    expect(numbers(weeks[5])).toEqual([30, 31, 1, 2, 3, 4, 5])
  })

  it('has every day of the month once, in order, whatever the month, and whole weeks', () => {
    for (const month of ['2024-02', '2023-02', '2026-09', '2026-10', '2026-12', '2023-01', '2100-12']) {
      const weeks = buildWeeks(month, [], [])
      const days = weeks.flatMap((w) => w.cells.flatMap((c) => (c.outside ? [] : [c.number])))
      const last = Number(monthRange(month).end.slice(8))
      expect(days).toEqual(Array.from({ length: last }, (_, i) => i + 1))
      expect(weeks.every((w) => w.cells.length === 7)).toBe(true)
      const all = weeks.flatMap((w) => w.cells.map((c) => c.day))
      expect(all[0]).toBe(gridRange(month).start)
      expect(all[all.length - 1]).toBe(gridRange(month).end)
    }
  })

  it('attaches what traded and which days have a note, and the days of the months around it in the grid too', () => {
    const weeks = buildWeeks(
      '2026-09',
      [
        day('2026-09-08', '100.00', 2),
        day('2026-08-31', '20.00'),
        day('2026-10-01', '30.00'),
        day('2026-10-20', '9.00'),
      ],
      ['2026-09-08', '2026-09-09', '2026-10-02'],
    )
    const cells = weeks.flatMap((w) => w.cells)
    const found = (d: string) => cells.find((c) => c.day === d)
    expect(found('2026-09-08')).toMatchObject({ number: 8, noted: true, result: { net_pnl: '100.00', trade_count: 2 } })
    expect(found('2026-09-09')).toMatchObject({ noted: true, result: undefined })
    expect(found('2026-09-10')).toMatchObject({ noted: false, result: undefined })
    expect(found('2026-08-31')).toMatchObject({ outside: true, result: { net_pnl: '20.00' } })
    expect(found('2026-10-02')).toMatchObject({ outside: true, noted: true })
    expect(found('2026-10-20')).toBeUndefined() // past the last week shown
  })

  it('totals the whole week, the days of the month before and after included', () => {
    // 29 November 2026 is a Sunday; the week runs to Saturday 5 December
    const weeks = buildWeeks('2026-12', [day('2026-11-30', '430.62', 6), day('2026-12-01', '387.10', 5)], [])
    expect(weeks[0]).toMatchObject({ start: '2026-11-29', net: '817.72', trades: 11 })
    const november = buildWeeks('2026-11', [day('2026-11-30', '430.62', 6), day('2026-12-01', '387.10', 5)], [])
    expect(november[november.length - 1]).toMatchObject({ start: '2026-11-29', net: '817.72', trades: 11 })
  })

  it('totals each week exactly, counts its trades, and says nothing for a week with none', () => {
    const weeks = buildWeeks(
      '2026-09',
      [day('2026-09-01', '0.10'), day('2026-09-02', '0.20', 3), day('2026-09-15', '-5.50', 2)],
      [],
    )
    expect(weeks[0]).toMatchObject({ net: '0.30', trades: 4 }) // 0.1 + 0.2, exactly
    expect(weeks[1]).toMatchObject({ net: null, trades: 0 })
    expect(weeks[2]).toMatchObject({ net: '-5.50', trades: 2 })
  })

  it('counts a week whose days add up to nothing as a week that traded', () => {
    const [week] = buildWeeks('2026-09', [day('2026-09-01', '50.00'), day('2026-09-02', '-50.00')], [])
    expect(week).toMatchObject({ net: '0.00', trades: 2 })
  })
})

describe('shading', () => {
  it('goes by size against the biggest day, win or loss, in three steps', () => {
    expect(shade('100.00', '100.00')).toBe(3)
    expect(shade('-100.00', '100.00')).toBe(3)
    expect(shade('66.00', '100.00')).toBe(3) // at the line
    expect(shade('65.99', '100.00')).toBe(2)
    expect(shade('33.00', '100.00')).toBe(2) // at the line
    expect(shade('32.99', '100.00')).toBe(1)
    expect(shade('0.01', '100.00')).toBe(1)
    expect(shade('-50.00', '100.00')).toBe(2)
  })

  it('never shades a flat day or a month with no size', () => {
    expect(shade('0.00', '100.00')).toBe(0)
    expect(shade('0.00', '0.00')).toBe(0)
    expect(shade('10.00', '0.00')).toBe(0)
  })

  it('finds the biggest day by size', () => {
    expect(largestDay([day('a', '10.00'), day('b', '-250.50'), day('c', '99.00')])).toBe('250.50')
    expect(largestDay([])).toBe('0.00')
  })
})

describe('the best and worst day', () => {
  const days = [
    day('2026-09-01', '10.00'),
    day('2026-09-02', '-30.00'),
    day('2026-09-03', '75.00'),
    day('2026-09-04', '75.00'),
    day('2026-09-05', '-30.00'),
  ]

  it('picks by net result and keeps the earlier day when two tie', () => {
    expect(extremeDay(days, 'best')?.day).toBe('2026-09-03')
    expect(extremeDay(days, 'worst')?.day).toBe('2026-09-02')
  })

  it('is nothing when nothing traded, and the only day when one did', () => {
    expect(extremeDay([], 'best')).toBeUndefined()
    expect(extremeDay([], 'worst')).toBeUndefined()
    expect(extremeDay([day('2026-09-01', '-5.00')], 'best')?.day).toBe('2026-09-01')
    expect(extremeDay([day('2026-09-01', '-5.00')], 'worst')?.day).toBe('2026-09-01')
  })

  it('compares as decimals, not as text', () => {
    expect(extremeDay([day('a', '9.00'), day('b', '10.00')], 'best')?.day).toBe('b')
    expect(extremeDay([day('a', '-9.00'), day('b', '-10.00')], 'worst')?.day).toBe('b')
  })
})

describe('weeks, Sunday to Saturday', () => {
  it('start on the Sunday on or before a day, across a month or a year', () => {
    expect(weekStart('2026-11-29')).toBe('2026-11-29') // a Sunday is its own week's start
    expect(weekStart('2026-12-05')).toBe('2026-11-29') // the Saturday after it
    expect(weekStart('2026-12-01')).toBe('2026-11-29')
    expect(weekStart('2027-01-01')).toBe('2026-12-27')
  })

  it('are named by their first and last day, with the year once, or twice across a new year', () => {
    expect(weekLabel('2026-11-08')).toBe('Nov 8 – Nov 14, 2026')
    expect(weekLabel('2026-11-29')).toBe('Nov 29 – Dec 5, 2026')
    expect(weekLabel('2026-12-27')).toBe('Dec 27, 2026 – Jan 2, 2027')
  })

  it('carry the Sunday they start on in the calendar, even when it is in the month before', () => {
    expect(buildWeeks('2026-09', [], []).map((w) => w.start)).toEqual([
      '2026-08-30',
      '2026-09-06',
      '2026-09-13',
      '2026-09-20',
      '2026-09-27',
    ])
  })
})

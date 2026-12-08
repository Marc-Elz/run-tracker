import { describe, expect, it } from 'vitest'
import {
  clampPeriod,
  defaultPeriod,
  inPeriod,
  isPeriodDefault,
  monthOf,
  monthRange,
  moveHandle,
  periodLabel,
} from '../runPeriod'

// Local times, as the app counts months in the phone's time zone
const at = (year: number, month: number, day = 15, hour = 12) =>
  new Date(year, month, day, hour).getTime()
const m = (year: number, month: number) => year * 12 + month

const NOW = at(2026, 11, 8) // Dec 2026

describe('monthOf', () => {
  it('counts months as year * 12 + month in local time', () => {
    expect(monthOf(at(2020, 3))).toBe(m(2020, 3))
    expect(monthOf(new Date(2026, 9, 31, 23, 50).getTime())).toBe(m(2026, 9))
    expect(monthOf(new Date(2026, 10, 1, 0, 5).getTime())).toBe(m(2026, 10))
  })
})

describe('monthRange', () => {
  it('runs from the oldest run to this month', () => {
    expect(monthRange([at(2023, 5), at(2020, 3), at(2026, 10)], NOW)).toEqual({
      from: m(2020, 3),
      to: m(2026, 11),
    })
  })
  it('reaches a run dated after this month', () => {
    expect(monthRange([at(2027, 1)], NOW)).toEqual({ from: m(2027, 1), to: m(2027, 1) })
  })
  it('is null without runs', () => expect(monthRange([], NOW)).toBeNull())
})

describe('defaultPeriod', () => {
  const range = { from: m(2020, 3), to: m(2026, 11) }
  it('reaches back the chosen number of months, this month included', () => {
    expect(defaultPeriod('6m', range)).toEqual({ from: m(2026, 6), to: m(2026, 11) })
    expect(defaultPeriod('1y', range)).toEqual({ from: m(2026, 0), to: m(2026, 11) })
    expect(defaultPeriod('2y', range)).toEqual({ from: m(2025, 0), to: m(2026, 11) })
    expect(defaultPeriod('all', range)).toEqual(range)
  })
  it('never starts before the oldest run', () => {
    const young = { from: m(2026, 9), to: m(2026, 11) }
    expect(defaultPeriod('1y', young)).toEqual(young)
  })
})

describe('clampPeriod', () => {
  const range = { from: m(2020, 3), to: m(2026, 11) }
  it('moves a period inside the range', () => {
    expect(clampPeriod({ from: m(2019, 0), to: m(2030, 0) }, range)).toEqual(range)
    expect(clampPeriod({ from: m(2030, 0), to: m(2031, 0) }, range)).toEqual({
      from: range.to,
      to: range.to,
    })
  })
})

describe('moveHandle', () => {
  const period = { from: m(2021, 0), to: m(2022, 0) }
  it('moves one handle', () => {
    expect(moveHandle(period, 'from', m(2020, 6))).toEqual({ from: m(2020, 6), to: m(2022, 0) })
    expect(moveHandle(period, 'to', m(2023, 6))).toEqual({ from: m(2021, 0), to: m(2023, 6) })
  })
  it('stops a handle at the other one, so they never cross', () => {
    expect(moveHandle(period, 'from', m(2024, 0))).toEqual({ from: m(2022, 0), to: m(2022, 0) })
    expect(moveHandle(period, 'to', m(2019, 0))).toEqual({ from: m(2021, 0), to: m(2021, 0) })
  })
})

describe('inPeriod', () => {
  const period = { from: m(2020, 3), to: m(2021, 2) }
  it('includes both end months whole', () => {
    expect(inPeriod(new Date(2020, 3, 1, 0, 1).getTime(), period)).toBe(true)
    expect(inPeriod(new Date(2021, 2, 31, 23, 59).getTime(), period)).toBe(true)
    expect(inPeriod(at(2020, 2), period)).toBe(false)
    expect(inPeriod(at(2021, 3), period)).toBe(false)
  })
})

describe('periodLabel', () => {
  it('names the first and last month, or the one month', () => {
    expect(periodLabel({ from: m(2020, 3), to: m(2021, 11) })).toBe('Apr 2020 – Dec 2021')
    expect(periodLabel({ from: m(2026, 11), to: m(2026, 11) })).toBe('Dec 2026')
  })
})

describe('isPeriodDefault', () => {
  it('accepts the four choices only', () => {
    expect(['6m', '1y', '2y', 'all'].every(isPeriodDefault)).toBe(true)
    expect(isPeriodDefault('3y')).toBe(false)
    expect(isPeriodDefault(null)).toBe(false)
  })
})

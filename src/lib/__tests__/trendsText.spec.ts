import { describe, expect, it } from 'vitest'
import {
  formatLongest,
  formatTrendBucket,
  formatTrendDay,
  formatTrendKm,
  trendAxisLabels,
} from '../trendsText'

const now = new Date(2026, 11, 21, 12).getTime()

describe('Trends wording', () => {
  it('names the year only when it is another one', () => {
    expect(formatTrendDay(new Date(2026, 11, 19).getTime(), now)).toBe('19 Dec')
    expect(formatTrendDay(new Date(2024, 11, 19).getTime(), now)).toBe('19 Dec 2024')
    expect(formatTrendDay(new Date(2026, 11, 19).getTime(), now, true)).toMatch(/^Sat,? 19 Dec$/)
  })

  it('writes distances with one decimal', () => {
    expect(formatTrendKm(16_040)).toBe('16.0 km')
  })

  it('names a week by its Monday and a month by its name', () => {
    const start = new Date(2026, 11, 14).getTime()
    expect(formatTrendBucket(start, 'week', now)).toBe('week of 14 Dec')
    expect(formatTrendBucket(new Date(2026, 11, 1).getTime(), 'month', now)).toBe('Dec 2026')
  })

  it('labels the weeks where a month or year begins', () => {
    const weeks = [21, 28, 35, 42].map((d) => new Date(2026, 11, d).getTime())
    expect(trendAxisLabels(weeks, 'week')).toEqual(['', '', '2027', ''])
  })

  it('labels half years by month, and only the years over a long time', () => {
    const months = (n: number) =>
      Array.from({ length: n }, (_, i) => new Date(2020, 3 + i, 1).getTime())
    const shown = (n: number) => trendAxisLabels(months(n), 'month').filter(Boolean)
    expect(shown(16)).toEqual(['Jul', '2021', 'Jul'])
    expect(shown(81)).toEqual(['2021', '2022', '2023', '2024', '2025', '2026'])
  })

  it('writes the longest run in minutes, or why there is none (#266)', () => {
    expect(formatLongest({ longestMs: 24 * 60_000, count: 2 })).toBe('24 min')
    expect(formatLongest({ longestMs: 40_000, count: 1 })).toBe('under 1 min')
    expect(formatLongest({ longestMs: 0, count: 1 })).toBe('no running')
    expect(formatLongest({ longestMs: 0, count: 0 })).toBe('no runs')
  })
})

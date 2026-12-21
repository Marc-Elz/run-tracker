import { describe, expect, it } from 'vitest'
import { formatTrendDay, formatTrendKm } from '../trendsText'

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
})

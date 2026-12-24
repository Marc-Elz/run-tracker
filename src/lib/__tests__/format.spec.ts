import { describe, expect, it } from 'vitest'
import {
  formatClock,
  formatClockSpan,
  formatDistanceKm,
  formatDuration,
  formatPace,
  formatRunDate,
  formatSpeed,
  runTitle,
} from '../format'

describe('formatDuration', () => {
  it('formats minutes and seconds', () => expect(formatDuration(65_000)).toBe('01:05'))
  it('adds hours when needed', () => expect(formatDuration(3_725_000)).toBe('1:02:05'))
  it('clamps negatives to zero', () => expect(formatDuration(-5)).toBe('00:00'))
})

describe('formatPace', () => {
  it('formats sec/km as m:ss', () => expect(formatPace(330)).toBe('5:30'))
  it('rounds 59.6 seconds up into the next minute', () => expect(formatPace(359.6)).toBe('6:00'))
  it('shows a placeholder when unknown', () => {
    expect(formatPace(null)).toBe('--:--')
    expect(formatPace(Infinity)).toBe('--:--')
    expect(formatPace(0)).toBe('--:--')
  })
  it('hides walking-pace noise', () => expect(formatPace(4000)).toBe('--:--'))
})

describe('formatSpeed (#218)', () => {
  it('turns sec/km into km/h with one decimal', () => {
    expect(formatSpeed(360)).toBe('10.0')
    expect(formatSpeed(330)).toBe('10.9')
    expect(formatSpeed(300)).toBe('12.0')
  })
  it('shows a placeholder when there is no distance or no time', () => {
    expect(formatSpeed(null)).toBe('--.-')
    expect(formatSpeed(Infinity)).toBe('--.-')
    expect(formatSpeed(0)).toBe('--.-')
  })
  it('is unknown from the same pace as formatPace', () => {
    expect([formatPace(3599), formatSpeed(3599)]).toEqual(['59:59', '1.0'])
    expect([formatPace(3600), formatSpeed(3600)]).toEqual(['--:--', '--.-'])
  })
})

describe('runTitle', () => {
  const startedAt = Date.UTC(2026, 9, 26, 7, 12)
  it('is the name when there is one', () =>
    expect(runTitle({ name: 'Morning loop', startedAt })).toBe('Morning loop'))
  it('falls back to the date and time', () =>
    expect(runTitle({ name: null, startedAt })).toMatch(
      /^\w{3} \d{1,2} \w{3}( \d{4})? · \d{2}:\d{2}$/,
    ))
})

describe('formatRunDate', () => {
  // Noon UTC: the same day in any time zone the tests run in
  const run = Date.UTC(2026, 9, 26, 12)
  it('leaves the year out for this year', () =>
    expect(formatRunDate(run, Date.UTC(2026, 11, 8))).toBe('Mon 26 Oct'))
  it('adds the year for an older run (#228)', () =>
    expect(formatRunDate(Date.UTC(2020, 3, 15, 12), Date.UTC(2026, 11, 8))).toBe('Wed 15 Apr 2020'))
  it('adds the year for last year once the year has turned', () =>
    expect(formatRunDate(run, Date.UTC(2027, 0, 2))).toBe('Mon 26 Oct 2026'))
})

describe('formatClockSpan', () => {
  const at = (h: number, m: number, s: number) => new Date(2026, 10, 30, h, m, s).getTime()
  it('gives minutes when the ends fall in different minutes', () =>
    expect(formatClockSpan(at(10, 50, 12), at(10, 51, 2))).toEqual(['10:50', '10:51']))
  it('adds seconds when both ends fall in the same minute', () =>
    expect(formatClockSpan(at(10, 50, 12), at(10, 50, 32))).toEqual(['10:50:12', '10:50:32']))
  it('matches formatClock for different minutes', () =>
    expect(formatClockSpan(6000, 600_000)).toEqual([formatClock(6000), formatClock(600_000)]))
})

describe('formatDistanceKm', () => {
  it('uses two decimals', () => expect(formatDistanceKm(2345)).toBe('2.35'))
})

import { describe, expect, it } from 'vitest'
import type { RunRecord } from '@/lib/db/runRepository'
import {
  bucketUnit,
  dayLevel,
  dayTotals,
  distanceBuckets,
  longestDay,
  effortBuckets,
  newestWith,
  trendRuns,
  trendSpan,
  weekStreak,
} from '../trends'

const run = (startedAt: number, distanceM = 5000, extra: Partial<RunRecord> = {}): RunRecord => ({
  id: String(startedAt),
  name: null,
  status: 'finished',
  startedAt,
  finishedAt: startedAt + 600_000,
  elapsedMs: 600_000,
  segment: 0,
  segmentStartedAt: null,
  movingMs: 600_000,
  distanceM,
  sessionId: null,
  recordingLostAt: null,
  ...extra,
})

// Local-time dates, so the tests hold in any time zone. 2026-12-21 is a Monday.
const at = (y: number, m: number, d: number, h = 12, min = 0) =>
  new Date(y, m - 1, d, h, min).getTime()
const midnight = (y: number, m: number, d: number) => at(y, m, d, 0)
const month = (y: number, m: number) => y * 12 + m - 1
const now = at(2026, 12, 21)

describe('trendRuns', () => {
  it('leaves out test runs and bike rides', () => {
    const real = run(now)
    expect(
      trendRuns([real, run(now, 1, { test: true }), run(now, 1, { activity: 'ride' })]),
    ).toEqual([real])
  })
})

describe('trendSpan', () => {
  it('is whole weeks at both ends of a past period', () => {
    // November 2026: the 1st is a Sunday, the 30th a Monday
    const span = trendSpan({ from: month(2026, 11), to: month(2026, 11) }, now)
    expect(span).toEqual({ from: midnight(2026, 10, 26), to: midnight(2026, 12, 6) })
  })

  it('stops today, or at a later run', () => {
    const december = { from: month(2026, 12), to: month(2026, 12) }
    expect(trendSpan(december, now).to).toBe(midnight(2026, 12, 21))
    expect(trendSpan(december, at(2026, 12, 24)).to).toBe(midnight(2026, 12, 24))
  })
})

describe('dayTotals', () => {
  const span = { from: midnight(2026, 12, 14), to: midnight(2026, 12, 21) }

  it('has every day, those without runs at zero, and adds up two runs on one day', () => {
    const days = dayTotals([run(at(2026, 12, 15, 8), 3000), run(at(2026, 12, 15, 18), 2000)], span)
    expect(days).toHaveLength(8)
    expect(days[0]).toEqual({ start: midnight(2026, 12, 14), distanceM: 0, count: 0 })
    expect(days[1]).toEqual({ start: midnight(2026, 12, 15), distanceM: 5000, count: 2 })
  })

  it('counts a run just before midnight on the day it started', () => {
    const days = dayTotals([run(at(2026, 12, 15, 23, 59))], span)
    expect(days.map((d) => d.count)).toEqual([0, 1, 0, 0, 0, 0, 0, 0])
  })

  it('has each day once around both clock changes', () => {
    const year = dayTotals([], { from: midnight(2026, 1, 5), to: midnight(2026, 12, 20) })
    expect(year).toHaveLength(350)
    expect(year.every((d) => new Date(d.start).getHours() === 0)).toBe(true)
    // So a column of the calendar always starts on a Monday
    expect(year.every((d, i) => new Date(d.start).getDay() === (i + 1) % 7)).toBe(true)
  })
})

describe('distanceBuckets', () => {
  it('uses weeks up to 12 months and months above it', () => {
    expect(bucketUnit({ from: month(2026, 1), to: month(2026, 12) })).toBe('week')
    expect(bucketUnit({ from: month(2025, 12), to: month(2026, 12) })).toBe('month')
  })

  it('shows weeks without runs as zero, and a week at the edge with its real distance', () => {
    const period = { from: month(2026, 11), to: month(2026, 11) }
    const runs = [run(at(2026, 10, 30), 4000), run(at(2026, 11, 1), 1000), run(at(2026, 11, 17))]
    const weeks = distanceBuckets(runs, period, trendSpan(period, now))
    expect(weeks.map((w) => [new Date(w.start).getDate(), w.distanceM, w.count])).toEqual([
      [26, 5000, 2],
      [2, 0, 0],
      [9, 0, 0],
      [16, 5000, 1],
      [23, 0, 0],
      [30, 0, 0],
    ])
  })

  it('shows every month of a long period, only with runs of the month itself', () => {
    const period = { from: month(2025, 11), to: month(2026, 12) }
    const runs = [run(at(2025, 10, 31), 9000), run(at(2025, 11, 1)), run(at(2026, 12, 20), 7000)]
    const months = distanceBuckets(runs, period, trendSpan(period, now))
    expect(months).toHaveLength(14)
    expect(months[0]).toEqual({ start: midnight(2025, 11, 1), distanceM: 5000, count: 1 })
    expect(months[1]!.count).toBe(0)
    expect(months[13]!.distanceM).toBe(7000)
  })
})

describe('weekStreak', () => {
  // Weeks start on 7 Dec, 14 Dec and, today, 21 Dec
  it('counts weeks with a run, however many', () => {
    const runs = [run(now), run(at(2026, 12, 20)), run(at(2026, 12, 14)), run(at(2026, 12, 7))]
    expect(weekStreak(runs, now)).toBe(3)
  })

  it('is not broken by the current week while that has no run', () => {
    expect(weekStreak([run(at(2026, 12, 15)), run(at(2026, 12, 13))], now)).toBe(2)
  })

  it('stops at a week without a run, and is 0 after a whole week off', () => {
    expect(weekStreak([run(at(2026, 12, 15)), run(at(2026, 12, 1))], now)).toBe(1)
    expect(weekStreak([run(at(2026, 12, 13))], now)).toBe(0)
    expect(weekStreak([], now)).toBe(0)
  })

  it('runs through both clock changes', () => {
    const runs = Array.from({ length: 45 }, (_, i) => run(at(2026, 12, 21 - 7 * i)))
    expect(weekStreak(runs, now)).toBe(45)
  })
})

describe('colours and the first pick', () => {
  it('has four levels, by quarter of the longest day', () => {
    expect([0, 1, 2500, 2501, 7500, 10_000].map((m) => dayLevel(m, 10_000))).toEqual([
      0, 1, 1, 2, 3, 4,
    ])
    expect(dayLevel(0, 0)).toBe(0)
  })

  it('takes the longest day over runs added up per day', () => {
    const runs = [run(at(2026, 12, 1, 8), 4000), run(at(2026, 12, 1, 18), 4000), run(now, 7000)]
    expect(longestDay(runs)).toBe(8000)
    expect(longestDay([])).toBe(0)
  })

  it('picks the newest with a run, or else the last', () => {
    const bucket = (count: number) => ({ start: 0, distanceM: count, count })
    expect(newestWith([bucket(1), bucket(2), bucket(0)], (b) => b.count > 0)).toBe(1)
    expect(newestWith([bucket(0), bucket(0)], (b) => b.count > 0)).toBe(1)
  })
})

describe('effortBuckets (#266)', () => {
  const effort = (r: RunRecord, runningMin: number, runningM: number, longestMin: number) =>
    [
      r.id,
      {
        runId: r.id,
        algo: 1,
        runningMs: runningMin * 60_000,
        runningM,
        longestMs: longestMin * 60_000,
      },
    ] as const
  const period = { from: month(2026, 12), to: month(2026, 12) }
  const span = trendSpan(period, now)

  it('adds up the running of a week, next to the whole runs, and takes the longest stretch', () => {
    const a = run(at(2026, 12, 8), 2000, { elapsedMs: 16 * 60_000 })
    const b = run(at(2026, 12, 10), 3000, { elapsedMs: 24 * 60_000 })
    const efforts = new Map([effort(a, 6, 1000, 3), effort(b, 12, 2000, 5)])
    const weeks = effortBuckets([a, b], efforts, period, span)
    expect(weeks.map((w) => w.start)).toEqual(
      distanceBuckets([a, b], period, span).map((w) => w.start),
    )
    expect(weeks[1]).toEqual({
      start: midnight(2026, 12, 7),
      count: 2,
      runningPace: 360,
      wholePace: 480,
      longestMs: 300_000,
    })
    // A week without runs has no pace, which breaks the line, and an empty bar
    expect(weeks[2]).toMatchObject({ count: 0, runningPace: null, wholePace: null, longestMs: 0 })
  })

  it('leaves a walk out of both paces, but counts it as a run', () => {
    const jog = run(at(2026, 12, 8), 2000, { elapsedMs: 16 * 60_000 })
    const walk = run(at(2026, 12, 10), 3000, { elapsedMs: 45 * 60_000 })
    const efforts = new Map([effort(jog, 6, 1000, 3), effort(walk, 0.5, 80, 0.5)])
    expect(effortBuckets([jog, walk], efforts, period, span)[1]).toMatchObject({
      count: 2,
      runningPace: 360,
      wholePace: 480,
    })
    expect(effortBuckets([walk], efforts, period, span)[1]).toMatchObject({
      count: 1,
      runningPace: null,
      wholePace: null,
    })
  })

  it('goes by month for a long period, and skips a run without a result', () => {
    const r = run(at(2026, 12, 8))
    const long = { from: month(2025, 1), to: month(2026, 12) }
    const months = effortBuckets([r], new Map(), long, trendSpan(long, now))
    expect(months).toHaveLength(24)
    expect(months[23]).toMatchObject({ count: 1, runningPace: null, longestMs: 0 })
  })
})

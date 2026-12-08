import { describe, expect, it } from 'vitest'
import type { RunRecord, StoredPoint } from '@/lib/db/runRepository'
import { summarizeTrack } from '../runStats'
import { buildRunSummary, buildSplits, toSegments } from '../runSummary'

const run = (over: Partial<RunRecord> = {}): RunRecord => ({
  id: 'r',
  name: null,
  status: 'finished',
  startedAt: 0,
  finishedAt: 100_000,
  elapsedMs: 100_000,
  segment: 0,
  segmentStartedAt: null,
  movingMs: 0,
  distanceM: 0,
  sessionId: null,
  recordingLostAt: null,
  ...over,
})

// 11 m north every 2 s (5.5 m/s): a steady run, inside the speed and step filters
const fix = (i: number, segment = 0, lat = 52): StoredPoint => ({
  segment,
  timestamp: i * 2000,
  lat: lat + i * 0.0001,
  lon: 4,
  accuracy: 5,
})

describe('toSegments', () => {
  it('groups points by segment and keeps empty segments', () => {
    const segments = toSegments([fix(0), fix(1, 2)], 3)
    expect(segments.map((s) => s.length)).toEqual([1, 0, 1, 0])
    expect(segments[0]![0]).not.toHaveProperty('segment')
  })
})

describe('buildSplits', () => {
  // fix() is ~11.1 m every 2 s, so a km takes ~90 points and ~180 s (3:00 /km)
  const track = (count: number, segment = 0, lat = 52) =>
    Array.from({ length: count }, (_, i) => fix(i, segment, lat))
  const splitsOf = (points: StoredPoint[], segment = 0) => buildSplits(toSegments(points, segment))

  it('has none without points or for a few metres of jitter', () => {
    expect(splitsOf([])).toEqual([])
    expect(splitsOf(track(1))).toEqual([])
  })

  it('gives one partial split for a run under a km', () => {
    const [only, ...rest] = splitsOf(track(31))
    expect(rest).toEqual([])
    expect(only).toMatchObject({ km: 1, partial: true, durationMs: 60_000 })
    expect(only!.distanceM).toBeCloseTo(333.6, 0)
    expect(only!.paceSecPerKm).toBeCloseTo(179.9, 0)
  })

  it('cuts whole kilometres with a partial one at the end, adding up to the total', () => {
    const points = track(226) // ~2.5 km
    const splits = splitsOf(points)
    expect(splits.map((s) => [s.km, s.partial])).toEqual([
      [1, false],
      [2, false],
      [3, true],
    ])
    expect(splits[0]!.distanceM).toBe(1000)
    expect(splits[0]!.paceSecPerKm).toBeCloseTo(180, 0)
    expect(splits[1]!.paceSecPerKm).toBeCloseTo(180, 0)
    const total = splits.reduce((sum, s) => sum + s.distanceM, 0)
    expect(total).toBeCloseTo(summarizeTrack(toSegments(points, 0)).distanceM, 3)
  })

  it('does not count a pause gap as distance or time', () => {
    // ~555 m, a long pause somewhere else, then ~555 m more: the first km spans the gap
    const later = track(51, 1, 53).map((p) => ({ ...p, timestamp: p.timestamp + 3_600_000 }))
    const [first, second, ...rest] = splitsOf([...track(51), ...later], 1)
    expect(rest).toEqual([])
    expect(first).toMatchObject({ km: 1, partial: false })
    expect(first!.durationMs).toBeLessThan(200_000)
    expect(second).toMatchObject({ km: 2, partial: true })
  })
})

describe('buildRunSummary', () => {
  it('computes totals from the raw points and draws the used ones', () => {
    const points = [fix(0), fix(1), fix(2), fix(3)]
    const summary = buildRunSummary(run({ elapsedMs: 6000 }), points)
    expect(summary.distanceM).toBeGreaterThan(30)
    expect(summary.movingMs).toBe(6000)
    expect(summary.lines).toHaveLength(1)
    expect(summary.lines[0]).toHaveLength(4)
    expect(summary.start).toEqual([4, 52])
    expect(summary.end![1]).toBeCloseTo(52.0003, 6)
    expect(summary.bounds).toEqual([4, 52, 4, summary.end![1]])
    expect(summary.avgPaceSecPerKm).toBeGreaterThan(0)
  })

  it('draws a pause gap as two lines, not one', () => {
    const points = [fix(0), fix(1), fix(2), fix(60, 1, 52.01), fix(61, 1, 52.01), fix(62, 1, 52.01)]
    const summary = buildRunSummary(run({ segment: 1 }), points)
    expect(summary.lines.map((l) => l.length)).toEqual([3, 3])
  })

  it('leaves out inaccurate fixes', () => {
    const noisy: StoredPoint = { ...fix(1), accuracy: 90 }
    const summary = buildRunSummary(run(), [fix(0), noisy, fix(2)])
    expect(summary.lines[0]).toHaveLength(2)
  })

  it('has no route and no pace without points', () => {
    const summary = buildRunSummary(run({ distanceM: 0 }), [])
    expect(summary.lines).toEqual([])
    expect(summary.start).toBeNull()
    expect(summary.end).toBeNull()
    expect(summary.bounds).toBeNull()
    expect(summary.avgPaceSecPerKm).toBeNull()
  })

  it('reports a moving pace faster than the elapsed-time pace', () => {
    // 4 fixes, 6 s of movement, but 12 s elapsed: half the run stood still
    const summary = buildRunSummary(run({ elapsedMs: 12_000 }), [fix(0), fix(1), fix(2), fix(3)])
    expect(summary.movingMs).toBe(6000)
    expect(summary.movingPaceSecPerKm).toBeGreaterThan(0)
    expect(summary.movingPaceSecPerKm!).toBeLessThan(summary.avgPaceSecPerKm!)
  })

  it('has no moving pace when nothing counted as moving', () => {
    // 11 m in 60 s is 0.19 m/s, under MIN_MOVING_SPEED_MPS, so the step adds distance but no time
    const crawl: StoredPoint[] = [
      { segment: 0, timestamp: 0, lat: 52, lon: 4, accuracy: 5 },
      { segment: 0, timestamp: 60_000, lat: 52.0001, lon: 4, accuracy: 5 },
    ]
    const summary = buildRunSummary(run({ elapsedMs: 60_000 }), crawl)
    expect(summary.movingMs).toBe(0)
    expect(summary.distanceM).toBeGreaterThan(10)
    expect(summary.movingPaceSecPerKm).toBeNull()
    expect(summary.avgPaceSecPerKm).toBeGreaterThan(0)
  })

  it('recomputes moving time from the points, not the value cached when the run was saved', () => {
    // A walk at 0.92 m/s: 5.5 m every 6 s for a minute. Saved before #195, when moving time
    // started at 1 m/s, it cached no moving time at all
    const walk: StoredPoint[] = Array.from({ length: 11 }, (_, i) => ({
      segment: 0,
      timestamp: i * 6000,
      lat: 52 + (i * 5.5) / 111_195,
      lon: 4,
      accuracy: 5,
    }))
    const summary = buildRunSummary(run({ elapsedMs: 60_000, movingMs: 0, distanceM: 55 }), walk)
    expect(summary.movingMs).toBe(60_000)
    expect(summary.movingPaceSecPerKm).toBeCloseTo(1091, -1)
  })

  it('takes both paces from the stored totals when a run has no points', () => {
    const stored = run({ distanceM: 1000, movingMs: 240_000, elapsedMs: 300_000 })
    const summary = buildRunSummary(stored, [])
    expect(summary.movingPaceSecPerKm).toBe(240)
    expect(summary.avgPaceSecPerKm).toBe(300)
  })

  it('handles a single point: a marker but no distance', () => {
    const summary = buildRunSummary(run(), [fix(0)])
    expect(summary.start).toEqual(summary.end)
    expect(summary.distanceM).toBe(0)
    expect(summary.avgPaceSecPerKm).toBeNull()
    expect(summary.movingPaceSecPerKm).toBeNull()
  })
})

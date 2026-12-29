import { describe, expect, it } from 'vitest'
import type { TrackPoint } from '../geo'
import { summarizeTrack } from '../runStats'
import type { RunStep, RunStepKind } from '../stepProgress'
import { buildRunParts, isDimmed, partHasRoute, partRanges, partStats } from '../runParts'

// 11 m north every 2 s (5.5 m/s): a steady run, inside the speed and step filters
const fix = (i: number): TrackPoint => ({
  lat: 52 + i * 0.0001,
  lon: 4,
  timestamp: i * 2000,
  accuracy: 5,
})
const fixes = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, k) => fix(from + k))

/** The run's totals right after fix `index` of segment `seg`, as the live run stored them */
function at(segments: TrackPoint[][], seg: number, index: number, elapsedMs: number) {
  const upTo = [...segments.slice(0, seg), segments[seg]!.slice(0, index + 1)]
  return { elapsedMs, distanceM: summarizeTrack(upTo).distanceM }
}

type Bound = { elapsedMs: number; distanceM: number }
function step(position: number, kind: RunStepKind, from: Bound, to: Bound | null): RunStep {
  return {
    position,
    kind,
    targetKind: 'none',
    targetValue: null,
    paceMin: null,
    paceMax: null,
    repetition: null,
    repetitions: null,
    startedElapsedMs: from.elapsedMs,
    startedDistanceM: from.distanceM,
    endedElapsedMs: to?.elapsedMs ?? null,
    endedDistanceM: to?.distanceM ?? null,
  }
}

const kinds = (r: ReturnType<typeof buildRunParts>) => r.parts.map((p) => p.kind)
const last = <T>(items: readonly T[]): T => items[items.length - 1]!

describe('partRanges', () => {
  const b = (n: number) => ({ elapsedMs: n * 1000, distanceM: n * 10 })

  it('has no parts without steps', () => {
    expect(partRanges([])).toEqual({ session: null, main: null })
  })

  it('leaves the leading warm-up and trailing cool-down out of the main work', () => {
    const steps = [
      step(0, 'warmup', b(0), b(1)),
      step(1, 'run', b(1), b(2)),
      step(2, 'walk', b(2), b(3)),
      step(3, 'cooldown', b(3), b(4)),
    ]
    expect(partRanges(steps)).toEqual({
      session: { from: b(0), to: b(4) },
      main: { from: b(1), to: b(3) },
    })
  })

  it('has no main work when the session stopped during the warm-up', () => {
    expect(partRanges([step(0, 'warmup', b(0), null)])).toEqual({
      session: { from: b(0), to: null },
      main: null,
    })
  })

  it('ends at the run end when the last step was still open', () => {
    const steps = [step(0, 'warmup', b(0), b(1)), step(1, 'run', b(1), null)]
    expect(partRanges(steps).main).toEqual({ from: b(1), to: null })
  })
})

describe('buildRunParts', () => {
  const run = { startedAt: 0, elapsedMs: 118_000 }

  it('gives only the full record for a run without steps', () => {
    const segments = [fixes(0, 59)]
    const result = buildRunParts(run, segments, [])
    expect(kinds(result)).toEqual(['full'])
    expect(result.stretches).toEqual([])
  })

  describe('a session with warm-up, cool-down and a walk home', () => {
    const segments = [fixes(0, 59)]
    const p = (i: number) => at(segments, 0, i, i * 2000)
    const steps = [
      step(0, 'warmup', p(0), p(10)),
      step(1, 'run', p(10), p(40)),
      step(2, 'cooldown', p(40), p(50)),
    ]
    const result = buildRunParts(run, segments, steps)

    it('offers all three parts', () => {
      expect(kinds(result)).toEqual(['full', 'session', 'main'])
    })

    it('cuts each part on the fixes where its steps start and end', () => {
      const [, session, main] = result.parts
      expect(session!.segments[0]![0]).toBe(segments[0]![0])
      expect(last(session!.segments[0]!)).toBe(segments[0]![50])
      expect(main!.segments[0]![0]).toBe(segments[0]![10])
      expect(last(main!.segments[0]!)).toBe(segments[0]![40])
    })

    it('gives each part its own time, distance, moving time and pace', () => {
      const main = partStats(result.parts[2]!)
      expect(main.elapsedMs).toBe(60_000)
      expect(main.distanceM).toBeCloseTo(p(40).distanceM - p(10).distanceM, 6)
      expect(main.movingMs).toBe(60_000)
      expect(main.avgPaceSecPerKm).toBeCloseTo(60 / (main.distanceM / 1000), 6)
      const session = partStats(result.parts[1]!)
      expect(session.elapsedMs).toBe(100_000)
      expect(session.distanceM).toBeCloseTo(p(50).distanceM, 6)
    })

    it('splits the route by step, without gaps between the stretches', () => {
      expect(result.stretches.map((s) => [s.kind, s.step])).toEqual([
        ['edge', 0],
        ['run', 1],
        ['edge', 2],
        ['rest', null],
      ])
      const [warmup, main] = result.stretches
      expect(last(warmup!.lines[0]!)).toEqual(main!.lines[0]![0])
    })
  })

  it('drops the main work when it is the whole session (no warm-up or cool-down)', () => {
    const segments = [fixes(0, 59)]
    const p = (i: number) => at(segments, 0, i, i * 2000)
    const result = buildRunParts(run, segments, [
      step(0, 'run', p(0), p(30)),
      step(1, 'walk', p(30), p(50)),
    ])
    expect(kinds(result)).toEqual(['full', 'session'])
    expect(result.stretches.map((s) => s.kind)).toEqual(['run', 'walk', 'rest'])
  })

  it('tells running from walking inside the main work, whatever the other steps are (#282)', () => {
    const segments = [fixes(0, 59)]
    const p = (i: number) => at(segments, 0, i, i * 2000)
    const order = ['warmup', 'run', 'recovery', 'run', 'warmup', 'walk', 'run', 'cooldown'] as const
    // Given out of order: the position decides
    const steps = order.map((kind, i) => step(i, kind, p(i * 7), p((i + 1) * 7))).reverse()
    const { stretches } = buildRunParts(run, segments, steps)
    expect(stretches.map((s) => s.kind)).toEqual([
      'edge',
      'run',
      'walk',
      'run',
      'walk',
      'walk',
      'run',
      'edge',
      'rest',
    ])
    expect(stretches.map((s) => s.step)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, null])
    stretches.slice(1).forEach((s, i) => {
      expect(s.lines[0]![0]).toEqual(last(last(stretches[i]!.lines)))
    })
  })

  it('keeps a pause inside a step a gap in its line (#282)', () => {
    const segments = [fixes(0, 20), fixes(30, 60)]
    const { stretches } = buildRunParts({ startedAt: 0, elapsedMs: 100_000 }, segments, [
      step(0, 'run', at(segments, 0, 0, 0), at(segments, 1, 10, 60_000)),
      step(1, 'walk', at(segments, 1, 10, 60_000), null),
    ])
    expect(stretches.map((s) => [s.kind, s.lines.length])).toEqual([
      ['run', 2],
      ['walk', 1],
    ])
  })

  it('drops the session when it is the whole record (stopped mid-session)', () => {
    const segments = [fixes(0, 59)]
    const p = (i: number) => at(segments, 0, i, i * 2000)
    const result = buildRunParts(run, segments, [
      step(0, 'warmup', p(0), p(10)),
      step(1, 'run', p(10), null),
    ])
    expect(kinds(result)).toEqual(['full', 'main'])
    expect(partStats(result.parts[1]!).elapsedMs).toBe(run.elapsedMs - 20_000)
  })

  it('drops the session when it only misses skipped fixes at the ends (found on device)', () => {
    // A poor first fix, then the run; Stop during the cool-down while standing, so the last
    // fixes are jitter the filter skips, and Stop closes the cool-down at the run's totals
    const standing = (i: number): TrackPoint => ({ ...fix(59), timestamp: i * 2000 })
    const segments = [
      [{ ...fix(-1), accuracy: 60 }, ...fixes(0, 59), standing(60), standing(61), standing(62)],
    ]
    const p = (i: number) => at(segments, 0, i + 1, i * 2000)
    const result = buildRunParts({ startedAt: -2000, elapsedMs: 126_000 }, segments, [
      step(0, 'warmup', { elapsedMs: 0, distanceM: 0 }, p(10)),
      step(1, 'run', p(10), p(40)),
      step(2, 'cooldown', p(40), { elapsedMs: 126_000, distanceM: p(59).distanceM }),
    ])
    expect(kinds(result)).toEqual(['full', 'main'])
  })

  it('offers only the full record when the session stopped during the warm-up', () => {
    const segments = [fixes(0, 59)]
    const result = buildRunParts(run, segments, [step(0, 'warmup', at(segments, 0, 0, 0), null)])
    expect(kinds(result)).toEqual(['full'])
    expect(result.stretches.map((s) => s.kind)).toEqual(['edge'])
  })

  it('places a bound at a pause in the segment after it, and keeps the pause a gap', () => {
    // Paused after fix 20, resumed at fix 30: the first fix after the pause adds no distance
    const segments = [fixes(0, 20), fixes(30, 60)]
    const pausedRun = { startedAt: 0, elapsedMs: 100_000 }
    const pause = at(segments, 0, 20, 40_000)
    const end = at(segments, 1, 20, 80_000)
    const result = buildRunParts(pausedRun, segments, [
      step(0, 'warmup', at(segments, 0, 0, 0), pause),
      step(1, 'run', pause, end),
      step(2, 'cooldown', end, null),
    ])
    const main = result.parts.find((p) => p.kind === 'main')!
    expect(main.segments).toHaveLength(1)
    expect(main.segments[0]![0]).toBe(segments[1]![0])
    expect(partStats(main).distanceM).toBeCloseTo(end.distanceM - pause.distanceM, 6)
    expect(partStats(main).elapsedMs).toBe(40_000)

    const session = result.parts.find((p) => p.kind === 'session')
    expect(session).toBeUndefined() // the cool-down runs to the end: same as the full record
  })
})

describe('bonus rounds (#285)', () => {
  const segments = [fixes(0, 80)]
  const p = (i: number) => at(segments, 0, i, i * 2000)
  const bonus = (position: number, kind: RunStepKind, from: number, to: number, n: number) => ({
    ...step(position, kind, p(from), p(to)),
    bonus: n,
  })

  it('are in the session and not in the main work, also with a cool-down stopped for them', () => {
    const { parts, stretches } = buildRunParts({ startedAt: 0, elapsedMs: 160_000 }, segments, [
      step(0, 'warmup', p(0), p(10)),
      step(1, 'run', p(10), p(20)),
      step(2, 'walk', p(20), p(30)),
      step(3, 'cooldown', p(30), p(35)),
      bonus(4, 'run', 35, 45, 1),
      bonus(5, 'walk', 45, 55, 1),
      step(6, 'cooldown', p(55), p(70)),
    ])
    const [, session, main] = parts
    expect(last(session!.segments[0]!)).toBe(segments[0]![70])
    expect([main!.segments[0]![0], last(main!.segments[0]!)]).toEqual([fix(10), fix(30)])
    expect(stretches.map((s) => [s.kind, s.step, s.bonus])).toEqual([
      ['edge', 0, false],
      ['run', 1, false],
      ['walk', 2, false],
      ['edge', 3, false],
      ['run', 4, true],
      ['walk', 5, true],
      ['edge', 6, false],
      ['rest', null, false],
    ])
  })

  it('draws the walk between a done session and a bonus round as rest', () => {
    const { parts, stretches } = buildRunParts({ startedAt: 0, elapsedMs: 160_000 }, segments, [
      step(0, 'run', p(0), p(20)),
      step(1, 'walk', p(20), p(30)),
      bonus(2, 'run', 40, 60, 1),
      bonus(3, 'walk', 60, 80, 1),
    ])
    expect(kinds({ parts, stretches })).toEqual(['full', 'main'])
    expect(stretches.map((s) => s.kind)).toEqual(['run', 'walk', 'rest', 'run', 'walk'])
    stretches.slice(1).forEach((s, i) => {
      expect(s.lines[0]![0]).toEqual(last(stretches[i]!.lines[0]!))
    })
  })
})

describe('partHasRoute', () => {
  it('needs two used fixes', () => {
    expect(partHasRoute({ kind: 'main', segments: [[fix(0)]], elapsedMs: 0 })).toBe(false)
    expect(partHasRoute({ kind: 'main', segments: [fixes(0, 1)], elapsedMs: 0 })).toBe(true)
  })
})

describe('isDimmed', () => {
  it('fades the stretches outside the picked part', () => {
    expect(isDimmed({ kind: 'rest', bonus: false }, 'full')).toBe(false)
    expect(isDimmed({ kind: 'rest', bonus: false }, 'session')).toBe(true)
    expect(isDimmed({ kind: 'edge', bonus: false }, 'session')).toBe(false)
    expect(isDimmed({ kind: 'edge', bonus: false }, 'main')).toBe(true)
    expect(isDimmed({ kind: 'run', bonus: false }, 'main')).toBe(false)
    expect(isDimmed({ kind: 'walk', bonus: false }, 'main')).toBe(false)
  })

  it('fades a bonus round in the main work only (#285)', () => {
    expect(isDimmed({ kind: 'run', bonus: true }, 'main')).toBe(true)
    expect(isDimmed({ kind: 'run', bonus: true }, 'session')).toBe(false)
  })
})

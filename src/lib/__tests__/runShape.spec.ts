import { describe, expect, it } from 'vitest'
import type { TrackPoint } from '@/lib/geo'
import type { SessionStep } from '@/lib/training'
import {
  fitLabel,
  planShape,
  runShape,
  shapeBlocks,
  shapeFit,
  shapeLabels,
  shapeText,
} from '../runShape'

const RUN = 2.7
const WALK = 1.4
const STAND = 0

/** A track going north, a fix every 5 s: [metres per second, minutes] per block */
function track(blocks: [number, number][], from = 0): TrackPoint[] {
  const points: TrackPoint[] = [{ lat: 53, lon: 6, timestamp: from }]
  let metres = 0
  let seconds = 0
  for (const [speed, minutes] of blocks) {
    for (let s = 5; s <= minutes * 60; s += 5) {
      metres += speed * 5
      seconds += 5
      points.push({ lat: 53 + metres / 111_195, lon: 6, timestamp: from + seconds * 1000 })
    }
  }
  return points
}

const rounds = (n: number, run: number, walk: number) =>
  Array.from({ length: n }, () => [
    [RUN, run],
    [WALK, walk],
  ]).flat() as [number, number][]

let stepId = 0
const step = (kind: SessionStep['kind'], minutes: number | null, over = {}): SessionStep => ({
  id: `${stepId++}`,
  sessionId: 's',
  position: 0,
  kind,
  targetKind: minutes === null ? 'none' : 'duration',
  targetValue: minutes === null ? null : minutes * 60,
  paceMin: null,
  paceMax: null,
  repetitions: null,
  span: null,
  ...over,
})
/** Warm-up, n × (run, walk), open cool-down */
const intervals = (n: number, run: number, walk: number) => [
  step('warmup', 5),
  step('repeat', null, { repetitions: n, span: 2 }),
  step('run', run),
  step('walk', walk),
  step('cooldown', null),
]

/** Minutes per block, e.g. ["walk 5", "run 3"] */
const blocks = (shape: ReturnType<typeof runShape>) =>
  shapeBlocks(shape!).map((b) => `${b.run ? 'run' : 'walk'} ${Math.round(b.cells / 3)}`)

describe('runShape', () => {
  it('reads the run and walk blocks from the speed', () => {
    expect(blocks(runShape([track([[WALK, 5], ...rounds(2, 3, 2), [WALK, 4]])]))).toEqual([
      'walk 5',
      'run 3',
      'walk 2',
      'run 3',
      'walk 6',
    ])
  })

  it('counts standing still as walking, without pulling the border between the two down', () => {
    const shape = runShape([track([[STAND, 8], ...rounds(3, 3, 3)])])
    expect(blocks(shape)).toEqual([
      'walk 8',
      'run 3',
      'walk 3',
      'run 3',
      'walk 3',
      'run 3',
      'walk 3',
    ])
  })

  it('sees one even pace as all running or all walking', () => {
    expect(new Set(runShape([track([[RUN, 10]])]))).toEqual(new Set([true]))
    expect(new Set(runShape([track([[WALK, 10]])]))).toEqual(new Set([false]))
    // A walk that speeds up a bit is still a walk
    expect(
      new Set(
        runShape([
          track([
            [1.2, 10],
            [1.75, 10],
          ]),
        ]),
      ),
    ).toEqual(new Set([false]))
  })

  it('leaves the time of a pause between segments out', () => {
    const shape = runShape([track([[RUN, 5]]), track([[WALK, 5]], 3_600_000)])
    expect(blocks(shape)).toEqual(['run 5', 'walk 5'])
  })

  it('has no shape for a recording that is too short or has no points', () => {
    expect(runShape([track([[RUN, 2]])])).toBeNull()
    expect(runShape([[]])).toBeNull()
    expect(runShape([])).toBeNull()
  })
})

describe('planShape', () => {
  it('writes the rounds out, without warm-up and cool-down', () => {
    expect(blocks(planShape(intervals(2, 3, 1)))).toEqual(['run 3', 'walk 1', 'run 3', 'walk 1'])
  })

  it('counts recovery as walking, and keeps step lengths that are no whole number of cells', () => {
    const shape = planShape([step('run', 7.5), step('recovery', 2.5), step('run', 5)])!
    expect(shape).toHaveLength(45)
    expect(shape.filter(Boolean)).toHaveLength(37)
  })

  it('has no shape when a step has no time, or there is nothing but warm-up', () => {
    expect(planShape([step('run', null)])).toBeNull()
    expect(planShape([step('run', null, { targetKind: 'distance', targetValue: 1000 })])).toBeNull()
    expect(planShape([step('warmup', 5)])).toBeNull()
    expect(planShape([])).toBeNull()
  })
})

describe('shapeFit', () => {
  const plan = planShape(intervals(4, 3, 3))!
  const fit = (...parts: [number, number][]) => shapeFit(plan, runShape([track(parts)])!)

  it('fits the session as planned, with or without what comes before and after it', () => {
    const session = rounds(4, 3, 3)
    expect(fit(...session)).toBeLessThan(0.05)
    expect(fit([STAND, 5], ...session, [WALK, 25])).toBeLessThan(0.05)
    expect(fit([WALK, 5], ...session, [WALK, 5])).toBeLessThan(0.05)
  })

  it('fits worse with other intervals, fewer rounds or running all the way', () => {
    expect(fitLabel(fit(...rounds(4, 3, 3)))).toBe('good')
    expect(fit(...rounds(8, 1, 2))).toBeGreaterThan(0.25)
    expect(fit(...rounds(2, 3, 3))).toBeGreaterThan(0.25)
    expect(fitLabel(fit([RUN, 24]))).toBe('weak')
  })

  it('counts only the running of extra rounds, so the session stays the best fit', () => {
    const run = runShape([track([[WALK, 5], ...rounds(13, 1, 2)])])!
    const own = shapeFit(planShape(intervals(10, 1, 2))!, run)
    expect(own).toBeCloseTo(0.1, 1)
    for (const other of [intervals(4, 3, 3), intervals(3, 10, 5), [step('walk', 45)]]) {
      expect(shapeFit(planShape(other)!, run)).toBeGreaterThan(own)
    }
  })
})

describe('shapeLabels', () => {
  const cells = (...parts: [boolean, number][]) =>
    parts.flatMap(([run, n]) => Array<boolean>(n).fill(run))
  const text = (shape: boolean[], scale?: number) =>
    shapeLabels(shape, scale).map((l) => `${l.run ? 'R' : 'w'}${l.minutes}`)

  it('writes rounded minutes in the middle of each block, none under half a minute', () => {
    const shape = cells([false, 15], [true, 5], [false, 1], [true, 9])
    expect(shapeLabels(shape)).toEqual([
      { run: false, minutes: 5, at: 0.25 },
      { run: true, minutes: 2, at: 17.5 / 30 },
      { run: true, minutes: 3, at: 25.5 / 30 },
    ])
  })

  it('labels every block of short intervals, also in a run of over an hour', () => {
    const shape = cells(
      ...Array.from(
        { length: 23 },
        (_, i) => [i % 2 === 0, i % 2 === 0 ? 3 : 6] as [boolean, number],
      ),
      [false, 100],
    )
    expect(text(shape)).toHaveLength(24)
  })

  it('keeps the longer block where two of a kind would overlap', () => {
    const shape = cells([true, 3], [false, 2], [true, 6], [false, 400])
    expect(text(shape)).toEqual(['w1', 'R2', 'w133'])
    // A wider scale takes room away too
    expect(text(cells([true, 3], [false, 3], [true, 6]), 400)).toEqual(['w1', 'R2'])
  })
})

describe('shapeText', () => {
  it('reads the blocks in minutes', () => {
    const shape = [false, ...Array<boolean>(9).fill(true), ...Array<boolean>(6).fill(false)]
    expect(shapeText(shape)).toBe('walk under 1, run 3, walk 2 min')
  })
})

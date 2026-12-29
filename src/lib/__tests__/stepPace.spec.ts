import { describe, expect, it } from 'vitest'
import type { Split } from '../runSummary'
import type { RunStep, RunStepKind } from '../stepProgress'
import { paceChart, stepPaces } from '../stepPace'

/** Steps one after the other: kind, seconds, metres and what differs from an open step */
function recorded(...list: [RunStepKind, number, number, Partial<RunStep>?][]): RunStep[] {
  let ms = 0
  let metres = 0
  return list.map(([kind, seconds, distance, over], position) => {
    const started = { startedElapsedMs: ms, startedDistanceM: metres }
    ms += seconds * 1000
    metres += distance
    return {
      position,
      kind,
      targetKind: 'none',
      targetValue: null,
      paceMin: null,
      paceMax: null,
      repetition: null,
      repetitions: null,
      ...started,
      endedElapsedMs: ms,
      endedDistanceM: metres,
      ...over,
    }
  })
}
const end = { elapsedMs: 3_600_000, distanceM: 9000 }
const target = { paceMin: 375, paceMax: 400 }
const split = (km: number, pace: number, partial = false): Split => ({
  km,
  distanceM: partial ? 300 : 1000,
  durationMs: pace * 1000,
  paceSecPerKm: pace,
  partial,
})

describe('stepPaces', () => {
  it('gives time, distance and pace of each step, in order', () => {
    const steps = recorded(['warmup', 300, 500], ['run', 180, 500], ['walk', 60, 100])
    expect(stepPaces([...steps].reverse(), end)).toMatchObject([
      { step: { kind: 'warmup' }, seconds: 300, metres: 500, paceSecPerKm: 600 },
      { step: { kind: 'run' }, seconds: 180, metres: 500, paceSecPerKm: 360 },
      { step: { kind: 'walk' }, seconds: 60, metres: 100, paceSecPerKm: 600 },
    ])
  })

  it('ends a step that was open at Stop where the run ended', () => {
    const open = { endedElapsedMs: null, endedDistanceM: null }
    const steps = recorded(['run', 100, 250], ['run', 0, 0, open])
    expect(stepPaces(steps, { elapsedMs: 300_000, distanceM: 750 })[1]).toMatchObject({
      seconds: 200,
      metres: 500,
      paceSecPerKm: 400,
    })
  })

  it('has no pace for a step without distance', () => {
    expect(stepPaces(recorded(['run', 60, 4]), end)[0]!.paceSecPerKm).toBeNull()
  })

  it('calls a run step too slow only when over 20% slower than the slow end of its target', () => {
    const slow = (kind: RunStepKind, pace: number, over: Partial<RunStep>) =>
      stepPaces(recorded([kind, pace, 1000, over]), end)[0]!.tooSlow
    expect(slow('run', 480, target)).toBe(false)
    expect(slow('run', 481, target)).toBe(true)
    expect(slow('run', 900, {})).toBe(false)
    expect(slow('run', 900, { paceMin: 375 })).toBe(false)
    expect(slow('walk', 900, target)).toBe(false)
  })
})

describe('paceChart', () => {
  it('names bonus rounds apart from the scheduled ones (#285)', () => {
    const chart = paceChart(
      recorded(
        ['run', 180, 500],
        ['walk', 60, 100],
        ['run', 180, 500],
        ['walk', 60, 100],
        ['run', 180, 500, { bonus: 1 }],
        ['walk', 60, 100, { bonus: 1 }],
      ),
      end,
      [],
    )!
    expect(chart.marks.map((m) => [m.name, m.label])).toEqual([
      ['Run 1 of 2', '1'],
      ['Run 2 of 2', '2'],
      ['Bonus 1 · Run', 'B1'],
    ])
    expect(chart.allSteps!.map((m) => m.name).slice(3)).toEqual([
      'Walk 2 of 2',
      'Bonus 1 · Run',
      'Bonus 1 · Walk',
    ])
  })

  it('opens on the numbered run steps, with all steps to switch to', () => {
    const chart = paceChart(
      recorded(
        ['warmup', 300, 500],
        ['run', 180, 500, target],
        ['walk', 60, 90],
        ['run', 180, 450],
      ),
      end,
      [],
    )
    expect(chart?.marks).toMatchObject([
      { id: 1, name: 'Run 1 of 2', label: '1', target: { fast: 375, slow: 400 }, other: false },
      { id: 3, name: 'Run 2 of 2', label: '2', target: null },
    ])
    expect(chart?.allSteps?.map((m) => [m.name, m.label, m.other])).toEqual([
      ['Warm-up', '', true],
      ['Run 1 of 2', '1', false],
      ['Walk', '', true],
      ['Run 2 of 2', '2', false],
    ])
  })

  it('has no switch when every step is a run step', () => {
    expect(paceChart(recorded(['run', 180, 500], ['run', 180, 500]), end, [])?.allSteps).toBeNull()
  })

  it('shows all steps when fewer than two run steps have a pace', () => {
    const chart = paceChart(recorded(['walk', 600, 900], ['run', 180, 500]), end, [])
    expect(chart).toMatchObject({ per: 'step', allSteps: null })
    expect(chart?.marks).toHaveLength(2)
  })

  it('reads a single pace as a target with equal ends', () => {
    const steps = recorded(['run', 180, 500, { paceMin: 390 }], ['run', 180, 500, { paceMax: 390 }])
    expect(paceChart(steps, end, [])?.marks.map((m) => m.target)).toEqual([
      { fast: 390, slow: 390 },
      { fast: 390, slow: 390 },
    ])
  })

  it('keeps the place of a step that mostly stood still, without a pace', () => {
    const steps = recorded(['run', 180, 500], ['run', 3600, 20], ['run', 180, 500])
    expect(paceChart(steps, end, [])?.marks.map((m) => m.paceSecPerKm)).toEqual([360, null, 360])
  })

  it('shows full kilometres without recorded steps, or with too few', () => {
    const splits = [split(1, 390), split(2, 400), split(3, 300, true)]
    const marks = [{ name: 'Km 1', paceSecPerKm: 390, target: null }, { name: 'Km 2' }]
    expect(paceChart([], end, splits)).toMatchObject({ per: 'km', marks, allSteps: null })
    expect(paceChart(recorded(['run', 900, 2300]), end, splits)).toMatchObject({ per: 'km', marks })
  })

  it('is no chart with fewer than two full kilometres', () => {
    expect(paceChart([], end, [split(1, 390), split(2, 400, true)])).toBeNull()
  })
})

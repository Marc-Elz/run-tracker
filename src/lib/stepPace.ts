/**
 * The pace of each step of a session run, and what the pace chart on the run summary shows (#67).
 * Pure functions, no Vue. A step's pace is over its run time, which leaves out pauses.
 */
import { formatPace } from './format'
import { slowerThanTarget } from './planVsDone'
import { paceSecPerKm } from './runStats'
import type { Split } from './runSummary'
import type { RunStep, StepTotals } from './stepProgress'
import { STEP_KIND_LABELS } from './training'

/** What was done in one step */
export interface StepPace {
  step: RunStep
  seconds: number
  metres: number
  /** Seconds per km; null when the step is too short to have one */
  paceSecPerKm: number | null
  /** A run step clearly slower than its target, by the rule of the off-plan hint */
  tooSlow: boolean
}

/** The recorded steps in order. A step still open at Stop ends where the run ended (`run`). */
export function stepPaces(steps: readonly RunStep[], run: StepTotals): StepPace[] {
  return [...steps]
    .sort((a, b) => a.position - b.position)
    .map((step) => {
      const ms = Math.max(0, (step.endedElapsedMs ?? run.elapsedMs) - step.startedElapsedMs)
      const metres = Math.max(0, (step.endedDistanceM ?? run.distanceM) - step.startedDistanceM)
      const pace = paceSecPerKm(ms, metres)
      return {
        step,
        seconds: ms / 1000,
        metres,
        paceSecPerKm: pace,
        tooSlow: step.kind === 'run' && pace !== null && slowerThanTarget(pace, step.paceMax),
      }
    })
}

/** One place on the pace chart: a step or a kilometre */
export interface PaceMark {
  /** Tells marks apart, also between the two views of a session run */
  id: number
  /** "Run 5 of 6", "Bonus 1 · Run", "Warm-up", "Km 4" */
  name: string
  /** Number under the chart, '' for none */
  label: string
  paceSecPerKm: number | null
  /** Fast and slow end of the target in s/km, the same twice for a single pace */
  target: { fast: number; slow: number } | null
  tooSlow: boolean
  /** A step that is not a run step: drawn as a ring */
  other: boolean
}

export interface PaceChartData {
  per: 'step' | 'km'
  /** What the chart opens on */
  marks: PaceMark[]
  /** Every step, when that is more than `marks`: offered with a switch */
  allSteps: PaceMark[] | null
}

/** Fewer places with a pace than this make no chart */
const MIN_MARKS = 2

const enough = (marks: readonly PaceMark[]) =>
  marks.filter((m) => m.paceSecPerKm !== null).length >= MIN_MARKS

/** A pace the app can write out; near standing still it has none */
const shownPace = (pace: number | null) => (formatPace(pace) === '--:--' ? null : pace)

function stepMarks(paces: readonly StepPace[]): PaceMark[] {
  const count = (kind: string) => paces.filter((p) => p.step.kind === kind && !p.step.bonus).length
  const seen = new Map<string, number>()
  return paces.map(({ step, paceSecPerKm: pace, tooSlow }) => {
    // A bonus round (#285) has its own number and doesn't count in "5 of 6"
    const number = step.bonus ?? (seen.get(step.kind) ?? 0) + 1
    if (!step.bonus) seen.set(step.kind, number)
    const total = count(step.kind)
    const kind = STEP_KIND_LABELS[step.kind]
    const fast = step.paceMin ?? step.paceMax
    const slow = step.paceMax ?? step.paceMin
    return {
      id: step.position,
      name: step.bonus
        ? `Bonus ${number} · ${kind}`
        : kind + (total > 1 ? ` ${number} of ${total}` : ''),
      label: step.kind === 'run' ? `${step.bonus ? 'B' : ''}${number}` : '',
      paceSecPerKm: shownPace(pace),
      target: fast === null || slow === null ? null : { fast, slow },
      tooSlow,
      other: step.kind !== 'run',
    }
  })
}

/**
 * What the pace chart shows for a run: its run steps, with all steps behind a switch; all steps
 * when there are too few run steps; or its full kilometres when it has no recorded steps. The
 * leftover after the last full km is left out, since a short stretch gives a jumpy pace. Null
 * when there is too little for a chart.
 */
export function paceChart(
  steps: readonly RunStep[],
  run: StepTotals,
  splits: readonly Split[],
): PaceChartData | null {
  const all = stepMarks(stepPaces(steps, run))
  const runs = all.filter((m) => !m.other)
  if (enough(runs)) {
    return { per: 'step', marks: runs, allSteps: all.length > runs.length ? all : null }
  }
  if (enough(all)) return { per: 'step', marks: all, allSteps: null }
  const kms = splits
    .filter((s) => !s.partial)
    .map((s) => ({
      id: s.km,
      name: `Km ${s.km}`,
      label: String(s.km),
      paceSecPerKm: shownPace(s.paceSecPerKm),
      target: null,
      tooSlow: false,
      other: false,
    }))
  return enough(kms) ? { per: 'km', marks: kms, allSteps: null } : null
}

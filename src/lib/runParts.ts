/**
 * The parts of a session run (#152): the full record (Start to Stop), the session (first step's
 * start to last step's end) and the main work (the session without its leading warm-up and
 * trailing cool-down). Pure functions, no Vue.
 *
 * A step's start and end are stored as run time and filtered distance (#101). They are placed on
 * the track by distance: the stored distance is the running total of the same filter that
 * `summarizeTrack` runs, so it lands exactly on a used fix. Run time only breaks a tie, where
 * the distance did not change between two used fixes (the first fix after a pause adds none).
 * Run time per fix is rebuilt from the fixes, since a manual pause's resume time is not stored;
 * it can be a few seconds off around a pause, which only matters on such a tie.
 */
import type { TrackPoint } from './geo'
import {
  acceptedPoints,
  addToSegment,
  emptySegmentFilter,
  paceSecPerKm,
  summarizeTrack,
} from './runStats'
import type { LngLat } from './runSummary'
import type { RunStep } from './stepProgress'

export const RUN_PART_KINDS = ['full', 'session', 'main'] as const
export type RunPartKind = (typeof RUN_PART_KINDS)[number]

export const RUN_PART_LABELS: Record<RunPartKind, string> = {
  full: 'Full',
  session: 'Session',
  main: 'Main work',
}

/** Index of the last item that matches, -1 when none does (the app's TS lib predates `findLastIndex`) */
function lastIndex<T>(items: readonly T[], match: (item: T) => boolean): number {
  for (let i = items.length - 1; i >= 0; i--) if (match(items[i]!)) return i
  return -1
}

/**
 * What a stretch of the route is: running or walking in the main work (#282), its warm-up and
 * cool-down, or outside the session. Each is drawn in its own colour.
 */
export type StretchKind = 'run' | 'walk' | 'edge' | 'rest'

export const STRETCH_COLORS: Record<StretchKind, string> = {
  run: '#f5c451',
  walk: '#a66bf0',
  edge: '#6cb4ee',
  rest: '#7d8790',
}

export const STRETCH_LABELS: Record<StretchKind, string> = {
  run: 'Run',
  walk: 'Walk/recovery',
  edge: 'Warm-up/cool-down',
  rest: 'Rest',
}

/** Where a part starts or ends on the run's own timeline */
export interface PartBound {
  elapsedMs: number
  distanceM: number
}

/** A part as step bounds; `to` null means the run's end (the last step was still open) */
export interface PartRange {
  from: PartBound
  to: PartBound | null
}

/** From the start of one step to the end of another, or of the same one */
const partRange = (first: RunStep, last: RunStep): PartRange => ({
  from: { elapsedMs: first.startedElapsedMs, distanceM: first.startedDistanceM },
  to:
    last.endedElapsedMs === null || last.endedDistanceM === null
      ? null
      : { elapsedMs: last.endedElapsedMs, distanceM: last.endedDistanceM },
})

/**
 * The session and main work of a run from its recorded steps; null for a part it does not have.
 * Main work is the scheduled work: it leaves out the warm-up steps at the start, the cool-down
 * steps at the end and the bonus rounds before them (#285), which are part of the session. It
 * is missing when the session was stopped before any other step.
 */
export function partRanges(steps: readonly RunStep[]): {
  session: PartRange | null
  main: PartRange | null
} {
  const sorted = [...steps].sort((a, b) => a.position - b.position)
  const first = sorted[0]
  const last = sorted[sorted.length - 1]
  if (!first || !last) return { session: null, main: null }
  const session = partRange(first, last)
  const i = sorted.findIndex((s) => s.kind !== 'warmup')
  const j = lastIndex(sorted, isScheduledWork)
  const main = i === -1 || j < i ? null : partRange(sorted[i]!, sorted[j]!)
  return { session, main }
}

/** Neither cool-down nor bonus round (#285); the last such step ends the main work */
const isScheduledWork = (s: RunStep) => s.kind !== 'cooldown' && !s.bonus

/** A raw fix in the segments: segment index and index within it */
interface Loc {
  seg: number
  index: number
}

/** A used fix that ends a filter step, with the run's totals there */
interface Anchor extends Loc {
  distanceM: number
  elapsedMs: number
}

/** Two distances closer than this are the same spot on the track (used fixes are ≥ 5 m apart) */
const SAME_DISTANCE_M = 0.5

/** Every used fix in run order with its running distance and rebuilt run time */
function anchorsOf(startedAt: number, segments: readonly TrackPoint[][]): Anchor[] {
  const anchors: Anchor[] = []
  let distanceM = 0
  let base = 0
  segments.forEach((segment, seg) => {
    if (segment.length === 0) return
    // The first segment starts at Start; a later one at its first fix (exact for an auto-resume)
    const start = seg === 0 ? startedAt : segment[0]!.timestamp
    const index = new Map(segment.map((p, i) => [p, i]))
    const filter = emptySegmentFilter()
    for (const point of segment) {
      const result = addToSegment(filter, point)
      if (!result.accepted) continue
      distanceM += result.meters
      const anchor = filter.accepted[filter.accepted.length - 1]!
      anchors.push({
        seg,
        index: index.get(anchor)!,
        distanceM,
        elapsedMs: base + Math.max(0, anchor.timestamp - start),
      })
    }
    base += Math.max(0, segment[segment.length - 1]!.timestamp - start)
  })
  return anchors
}

/** The used fix where a bound falls: nearest by distance, a tie settled by run time */
function locate(anchors: readonly Anchor[], bound: PartBound): Anchor | null {
  let best = Infinity
  for (const a of anchors) best = Math.min(best, Math.abs(a.distanceM - bound.distanceM))
  const tied = anchors.filter(
    (a) => Math.abs(a.distanceM - bound.distanceM) <= best + SAME_DISTANCE_M,
  )
  return tied[lastIndex(tied, (a) => a.elapsedMs <= bound.elapsedMs)] ?? tied[0] ?? null
}

const before = (a: Loc, b: Loc) => a.seg < b.seg || (a.seg === b.seg && a.index < b.index)
const same = (a: Loc, b: Loc) => a.seg === b.seg && a.index === b.index

/** The raw fixes from `a` to `b`, both included, keeping the segment split (a pause stays a gap) */
function slice(segments: readonly TrackPoint[][], a: Loc, b: Loc): TrackPoint[][] {
  if (before(b, a)) return []
  const out: TrackPoint[][] = []
  for (let seg = a.seg; seg <= b.seg; seg++) {
    const segment = segments[seg] ?? []
    out.push(segment.slice(seg === a.seg ? a.index : 0, seg === b.seg ? b.index + 1 : undefined))
  }
  return out
}

/** One part of a run, ready for the summary's stats, splits and export */
export interface RunPart {
  kind: RunPartKind
  /** The raw fixes of the part, per segment */
  segments: TrackPoint[][]
  /** Run time of the part, from the step bounds (the whole run's for the full record) */
  elapsedMs: number
}

/** A stretch of the route: one step, or what lies before or after the session */
export interface Stretch {
  kind: StretchKind
  /** Position of its step, the same as the step's mark on the pace chart; null outside the steps */
  step: number | null
  /** Part of a bonus round (#285): in the session, not in the main work */
  bonus: boolean
  lines: LngLat[][]
}

export interface RunParts {
  /** The parts to offer, full record first; a part identical to the one around it is left out */
  parts: RunPart[]
  /** The route split by step, for the map; empty for a run without session steps */
  stretches: Stretch[]
}

/**
 * The parts of a run and its route split by step. A run without steps (a free run, an
 * imported one, steps that could not be read) has only the full record and no stretches.
 */
export function buildRunParts(
  run: { startedAt: number; elapsedMs: number },
  segments: TrackPoint[][],
  steps: readonly RunStep[],
): RunParts {
  const full: RunPart = { kind: 'full', segments, elapsedMs: run.elapsedMs }
  const ranges = partRanges(steps)
  const anchors = anchorsOf(run.startedAt, segments)
  if (!ranges.session || anchors.length === 0) return { parts: [full], stretches: [] }
  // The run's ends are its first and last used fixes: fixes the filter skips before or after
  // them (a poor first fix, jitter while standing at Stop) add nothing, and comparing against
  // them would offer a session that is the full record under another name
  const runStart: Loc = anchors[0]!
  const runEnd: Loc = anchors[anchors.length - 1]!

  const resolve = (range: PartRange) => ({
    from: locate(anchors, range.from)!,
    to: range.to === null ? runEnd : locate(anchors, range.to)!,
    elapsedMs: (range.to?.elapsedMs ?? run.elapsedMs) - range.from.elapsedMs,
  })
  const session = resolve(ranges.session)
  const main = ranges.main ? resolve(ranges.main) : null

  const parts: RunPart[] = [full]
  const isFull = same(session.from, runStart) && same(session.to, runEnd)
  if (!isFull) {
    parts.push({
      kind: 'session',
      segments: slice(segments, session.from, session.to),
      elapsedMs: Math.max(0, session.elapsedMs),
    })
  }
  const outer = isFull ? { from: runStart, to: runEnd } : session
  if (main && !(same(main.from, outer.from) && same(main.to, outer.to))) {
    parts.push({
      kind: 'main',
      segments: slice(segments, main.from, main.to),
      elapsedMs: Math.max(0, main.elapsedMs),
    })
  }

  // Neighbouring stretches share their boundary fix, so the coloured line has no gaps
  const sorted = [...steps].sort((a, b) => a.position - b.position)
  const firstMain = sorted.findIndex((s) => s.kind !== 'warmup')
  const lastMain = lastIndex(sorted, isScheduledWork)
  const kindOf = (step: RunStep, i: number): StretchKind => {
    if (!step.bonus && (firstMain === -1 || i < firstMain || i > lastMain)) return 'edge'
    return step.kind === 'run' ? 'run' : 'walk'
  }
  type Piece = [Omit<Stretch, 'lines'>, Loc, Loc]
  const rest = { kind: 'rest', step: null, bonus: false } as const
  const pieces: Piece[] = []
  let reached: Loc = runStart
  sorted.forEach((step, i) => {
    const { from, to } = resolve(partRange(step, step))
    // Before the session, and between a done session and a bonus round; elsewhere it is empty
    pieces.push([rest, reached, from])
    const stretch = { kind: kindOf(step, i), step: step.position, bonus: Boolean(step.bonus) }
    pieces.push([stretch, from, to])
    reached = to
  })
  pieces.push([rest, reached, runEnd])
  const stretches: Stretch[] = []
  for (const [stretch, a, b] of pieces) {
    const lines = slice(segments, a, b)
      .map((seg) => acceptedPoints(seg).map((p): LngLat => [p.lon, p.lat]))
      .filter((line) => line.length > 1)
    if (lines.length > 0) stretches.push({ ...stretch, lines })
  }
  return { parts, stretches }
}

/** The numbers the summary shows for a part */
export interface PartStats {
  distanceM: number
  elapsedMs: number
  movingMs: number
  avgPaceSecPerKm: number | null
  movingPaceSecPerKm: number | null
}

/** A part's distance and moving time from its fixes, its time from its step bounds */
export function partStats(part: RunPart): PartStats {
  const { distanceM, movingMs } = summarizeTrack(part.segments)
  return {
    distanceM,
    elapsedMs: part.elapsedMs,
    movingMs,
    avgPaceSecPerKm: paceSecPerKm(part.elapsedMs, distanceM),
    movingPaceSecPerKm: paceSecPerKm(movingMs, distanceM),
  }
}

/** Whether a part has a route to export: at least two used fixes */
export function partHasRoute(part: RunPart): boolean {
  return part.segments.some((seg) => acceptedPoints(seg).length > 1)
}

/**
 * How a stretch shows while a part is picked: faint when it lies outside the part. The parts are
 * nested (full ⊃ session ⊃ main) and a stretch's kind tells its innermost part, so a stretch is
 * outside when it ranks below the picked part. A bonus round is in the session only (#285).
 */
export function isDimmed(
  { kind, bonus }: Pick<Stretch, 'kind' | 'bonus'>,
  picked: RunPartKind,
): boolean {
  const stretchRank: Record<StretchKind, number> = { rest: 0, edge: 1, walk: 2, run: 2 }
  const partRank: Record<RunPartKind, number> = { full: 0, session: 1, main: 2 }
  return (bonus ? 1 : stretchRank[kind]) < partRank[picked]
}

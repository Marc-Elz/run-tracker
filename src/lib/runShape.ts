/**
 * The shape of a run (#230): when it ran and when it walked, read from the GPS speed, and the
 * same for the steps of a session. Shown as bars, so a run can be told apart by eye when it is
 * linked to a session. Pure.
 */
import { distanceMeters, type TrackPoint } from './geo'
import { acceptedPoints } from './runStats'
import { expandSteps } from './stepProgress'
import type { SessionStep } from './training'

/** One entry per `CELL_S` seconds: true while running, false while walking or standing still */
export type Shape = readonly boolean[]

/** Seconds per entry of a shape */
export const CELL_S = 20
/** Speed is averaged over this many seconds around a moment, to even out GPS noise */
const WINDOW_S = 40
/** A recording shorter than this has no shape worth comparing */
const MIN_SHAPE_S = 180
/** Slower than this is standing still: it counts as walking, but says nothing about walking pace */
const STANDING_MPS = 0.5
/** Faster than this is a GPS jump, left out when working out the typical speeds */
const JUMP_MPS = 5
/** Typical walking and running speed, to start the split from */
const WALK_START_MPS = 1.4
const RUN_START_MPS = 2.6
/** Closer together than this, the two speeds are one pace: all running or all walking */
const MIN_SPLIT_MPS = 0.45
/** One even pace counts as running from this speed (about 8:30 min/km) */
const EVEN_RUN_MPS = 1.95

const mean = (values: readonly number[], fallback: number) =>
  values.length === 0 ? fallback : values.reduce((sum, v) => sum + v, 0) / values.length

/** `CELL_S` seconds of a run; the last one can be shorter */
export interface RunCell {
  /** True while running, false while walking or standing still */
  run: boolean
  seconds: number
  metres: number
}

export interface RunCells {
  cells: RunCell[]
  /** Where the run was paused, in seconds from its start without the pauses */
  pausesAt: number[]
}

/** The cells with the speed around the middle of each; pauses between segments are left out */
function measureCells(segments: readonly TrackPoint[][]) {
  const times = [0]
  const metres = [0]
  const pausesAt: number[] = []
  for (const segment of segments) {
    const points = acceptedPoints(segment)
    if (points.length > 1 && times.length > 1) pausesAt.push(times[times.length - 1]!)
    for (let i = 1; i < points.length; i++) {
      const last = times.length - 1
      times.push(times[last]! + (points[i]!.timestamp - points[i - 1]!.timestamp) / 1000)
      metres.push(metres[last]! + distanceMeters(points[i - 1]!, points[i]!))
    }
  }
  const total = times[times.length - 1]!
  if (total < MIN_SHAPE_S) return null

  /** Distance at `time`, on the line between the fixes around it; asked in rising order per `from` */
  const distanceAt = (time: number, from: { i: number }) => {
    while (from.i < times.length - 2 && times[from.i + 1]! < time) from.i++
    const [t0, t1] = [times[from.i]!, times[from.i + 1]!]
    const [d0, d1] = [metres[from.i]!, metres[from.i + 1]!]
    return d0 + ((d1 - d0) * (time - t0)) / (t1 - t0)
  }
  const cells: { speed: number; seconds: number; metres: number }[] = []
  const start = { i: 0 }
  const end = { i: 0 }
  const edge = { i: 0 }
  let metresBefore = 0
  for (let middle = CELL_S / 2; middle < total; middle += CELL_S) {
    const a = Math.max(0, middle - WINDOW_S / 2)
    const b = Math.min(total, middle + WINDOW_S / 2)
    const cellEnd = Math.min(total, middle + CELL_S / 2)
    const metresAfter = distanceAt(cellEnd, edge)
    cells.push({
      speed: (distanceAt(b, end) - distanceAt(a, start)) / (b - a),
      seconds: cellEnd - (middle - CELL_S / 2),
      metres: metresAfter - metresBefore,
    })
    metresBefore = metresAfter
  }
  return { cells, pausesAt }
}

/**
 * The run in cells, each running or walking. The border between the two comes from the run's own speeds (two
 * groups, each around its average), since a slow runner's jog can be near another's walk. Null when
 * the recording is too short to tell.
 */
export function runCells(segments: readonly TrackPoint[][]): RunCells | null {
  const measured = measureCells(segments)
  if (measured === null) return null
  const speeds = measured.cells.map((c) => c.speed)
  const withRunning = (isRunning: (speed: number) => boolean): RunCells => ({
    cells: measured.cells.map(({ speed, seconds, metres }) => ({
      run: isRunning(speed),
      seconds,
      metres,
    })),
    pausesAt: measured.pausesAt,
  })
  const moving = speeds.filter((v) => v > STANDING_MPS && v < JUMP_MPS)
  let walk = WALK_START_MPS
  let run = RUN_START_MPS
  for (let round = 0; round < 20; round++) {
    const border = (walk + run) / 2
    walk = mean(
      moving.filter((v) => v < border),
      walk,
    )
    run = mean(
      moving.filter((v) => v >= border),
      run,
    )
  }
  // One pace all the way, or a "running" group that is only brisk walking
  if (run - walk < MIN_SPLIT_MPS || run < EVEN_RUN_MPS) {
    const running = mean(moving, 0) >= EVEN_RUN_MPS
    return withRunning(() => running)
  }
  const border = (walk + run) / 2
  return withRunning((v) => v >= border)
}

/** When a run ran and walked; null when the recording is too short to tell */
export function runShape(segments: readonly TrackPoint[][]): Shape | null {
  return runCells(segments)?.cells.map((c) => c.run) ?? null
}

/**
 * When a session runs and walks, without warm-up and cool-down. Null when that can't be told:
 * a step without a time, or no steps at all.
 */
export function planShape(steps: SessionStep[]): Shape | null {
  const shape: boolean[] = []
  let seconds = 0
  for (const step of expandSteps(steps)) {
    if (step.kind === 'warmup' || step.kind === 'cooldown') continue
    if (step.targetKind !== 'duration' || step.targetValue === null) return null
    seconds += step.targetValue
    while ((shape.length + 0.5) * CELL_S < seconds) shape.push(step.kind === 'run')
  }
  return shape.length === 0 ? null : shape
}

const cellMinutes = (cells: number) => Math.round((cells * CELL_S) / 60)

/** The shape as blocks, for the bar and its description */
export function shapeBlocks(shape: Shape): { run: boolean; cells: number }[] {
  const blocks: { run: boolean; cells: number }[] = []
  for (const run of shape) {
    const last = blocks[blocks.length - 1]
    if (last?.run === run) last.cells++
    else blocks.push({ run, cells: 1 })
  }
  return blocks
}

/** "walk 5, run 3, walk 3 min", for screen readers; blocks under half a minute read as "under 1" */
export function shapeText(shape: Shape): string {
  const parts = shapeBlocks(shape).map(({ run, cells }) => {
    const minutes = cellMinutes(cells)
    return `${run ? 'run' : 'walk'} ${minutes === 0 ? 'under 1' : minutes}`
  })
  return `${parts.join(', ')} min`
}

/** Narrowest bar the minutes must stay readable in, and room for a digit, in px */
const BAR_PX = 260
const DIGIT_PX = 6.5
const GAP_PX = 2

export interface ShapeLabel {
  run: boolean
  /** Whole minutes of the block */
  minutes: number
  /** Middle of the block, as a share of the shape (0 to 1) */
  at: number
}

/**
 * The minutes to write at the blocks of a bar, rounded. Running and walking are written on lines
 * of their own, so a label only has to fit between its own kind; where it doesn't, the longer
 * block keeps its label. Blocks under half a minute get none. `scale`: see `RunShapeBar`.
 */
export function shapeLabels(shape: Shape, scale = shape.length): ShapeLabel[] {
  let start = 0
  const all = shapeBlocks(shape).map(({ run, cells }) => {
    const label = { run, cells, middle: start + cells / 2, minutes: cellMinutes(cells) }
    start += cells
    return label
  })
  const width = (l: { minutes: number }) => String(l.minutes).length * DIGIT_PX
  const kept: typeof all = []
  for (const l of all.filter((x) => x.minutes > 0).sort((a, b) => b.cells - a.cells)) {
    const fits = kept.every((k) => {
      const distance = (Math.abs(k.middle - l.middle) / scale) * BAR_PX
      return k.run !== l.run || distance >= (width(k) + width(l)) / 2 + GAP_PX
    })
    if (fits) kept.push(l)
  }
  return kept
    .sort((a, b) => a.middle - b.middle)
    .map(({ run, minutes, middle }) => ({ run, minutes, at: middle / shape.length }))
}

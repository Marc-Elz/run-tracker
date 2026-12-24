/** The number work behind the hand-drawn graphs (#237). Pure. */

const STEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000]

/** Round axis values from 0 to just above `max`, in at most `count` steps */
export function ticksFromZero(max: number, count = 4): number[] {
  const step = STEPS.find((s) => max / s <= count) ?? Math.ceil(max / count)
  const steps = Math.max(1, Math.ceil(max / step))
  return Array.from({ length: steps + 1 }, (_, i) => i * step)
}

/** Seconds per km between the grid lines of a pace axis, and the most steps that stay readable */
const PACE_STEPS = [30, 60, 120, 300]
const MAX_PACE_STEPS = 6

/** Axis values around paces from `fastest` to `slowest`, slowest first: faster is drawn higher */
export function paceTicks(fastest: number, slowest: number): number[] {
  const step =
    PACE_STEPS.find((s) => Math.ceil(slowest / s) - Math.floor(fastest / s) <= MAX_PACE_STEPS) ??
    Math.ceil(slowest / MAX_PACE_STEPS / 60) * 60
  const top = Math.floor(fastest / step)
  const steps = Math.max(1, Math.ceil(slowest / step) - top)
  return Array.from({ length: steps + 1 }, (_, i) => (top + steps - i) * step)
}

/** Km/h between the grid lines of a speed axis */
const SPEED_STEPS = [0.5, 1, 2, 5, 10]

/** Axis values around speeds in km/h, slowest first; as many as a pace axis has at most */
export function speedTicks(slowest: number, fastest: number): number[] {
  const steps = (s: number) => Math.max(1, Math.ceil(fastest / s) - Math.floor(slowest / s))
  const step =
    SPEED_STEPS.find((s) => steps(s) <= MAX_PACE_STEPS) ?? Math.ceil(fastest / MAX_PACE_STEPS)
  const bottom = Math.floor(slowest / step)
  return Array.from({ length: steps(step) + 1 }, (_, i) => (bottom + i) * step)
}

/** The places of a line in unbroken pieces: a missing value (null) breaks the line */
export function linePieces(values: readonly (number | null)[]): number[][] {
  const pieces: number[][] = []
  values.forEach((value, i) => {
    if (value === null) return
    if (i > 0 && values[i - 1] !== null) pieces[pieces.length - 1]!.push(i)
    else pieces.push([i])
  })
  return pieces
}

/** Maps a value from one range to another, such as km to pixels; `to` may run backwards */
export function scale(from: readonly [number, number], to: readonly [number, number]) {
  const factor = (to[1] - to[0]) / (from[1] - from[0])
  return (value: number) => to[0] + (value - from[0]) * factor
}

/** Leaves out the labels (as '') that would touch the one kept before them */
export function fitLabels(labels: readonly string[], step: number, minGap: number): string[] {
  let last = -Infinity
  return labels.map((label, i) => {
    if (label === '' || (i - last) * step < minGap) return ''
    last = i
    return label
  })
}

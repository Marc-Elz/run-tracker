/** The number work behind the hand-drawn graphs (#237). Pure. */

const STEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000]

/** Round axis values from 0 to just above `max`, in at most `count` steps */
export function ticksFromZero(max: number, count = 4): number[] {
  const step = STEPS.find((s) => max / s <= count) ?? Math.ceil(max / count)
  const steps = Math.max(1, Math.ceil(max / step))
  return Array.from({ length: steps + 1 }, (_, i) => i * step)
}

const PACE_STEPS = [30, 60, 120, 300]

/**
 * Round axis values in s/km around `fastest` and `slowest`, in at most `count` steps where that
 * fits. From slow to fast: a graph draws its first value at the bottom, and faster belongs on top.
 */
export function paceTicks(fastest: number, slowest: number, count = 4): number[] {
  const steps = (step: number) =>
    Math.max(1, Math.ceil(slowest / step) - Math.floor(fastest / step))
  const step = PACE_STEPS.find((s) => steps(s) <= count) ?? PACE_STEPS[PACE_STEPS.length - 1]!
  const top = Math.floor(fastest / step) * step
  return Array.from({ length: steps(step) + 1 }, (_, i) => top + i * step).reverse()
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

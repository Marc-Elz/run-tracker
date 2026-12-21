/**
 * Training colours (#209, scheme chosen in #210): every program has a colour family, a fixed 60°
 * slot of the OKLCH hue wheel, and each of its sessions a step through it, from light (early) to
 * dark (late), ordered by week, then session. Runs outside a program are grey. Pure: the heatmap
 * and History (#181) both use it, so a program has the same colours on every screen.
 */
import {
  SESSION_TYPE_LABELS,
  sessionPlaces,
  type ProgramSession,
  type SessionType,
  type TrainingProgram,
} from './training'

export const COLOR_FAMILY_COUNT = 4
export type ColorFamily = 0 | 1 | 2 | 3
export const COLOR_FAMILIES: readonly ColorFamily[] = [0, 1, 2, 3]

/** Centre hue of each family in degrees (90° apart, so neighbours stay far apart), and its name */
const FAMILY_HUES: Record<ColorFamily, number> = { 0: 215, 1: 35, 2: 305, 3: 125 }
export const COLOR_FAMILY_NAMES: Record<ColorFamily, string> = {
  0: 'Blue',
  1: 'Orange',
  2: 'Magenta',
  3: 'Green',
}
/** How much of the hue wheel one family spans */
const FAMILY_WIDTH = 60

/** Runs without a program, and runs whose session or program was deleted */
export const NO_PROGRAM_COLOR = '#7d8790'

export const isColorFamily = (v: unknown): v is ColorFamily =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < COLOR_FAMILY_COUNT

/** The family used by the fewest of these programs' families; the lowest one on a tie */
export function leastUsedFamily(families: readonly number[]): ColorFamily {
  const uses = COLOR_FAMILIES.map((f) => families.filter((g) => g === f).length)
  return uses.indexOf(Math.min(...uses)) as ColorFamily
}

const gamma = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)
const hex2 = (x: number) =>
  Math.round(Math.min(1, Math.max(0, gamma(x))) * 255)
    .toString(16)
    .padStart(2, '0')

/**
 * An OKLCH colour as "#rrggbb" (sRGB, out-of-gamut channels clamped). Hex rather than an
 * `oklch()` string, so MapLibre and older WebViews need no CSS Color 4 support.
 */
export function oklchToHex(l: number, c: number, hueDeg: number): string {
  const h = (hueDeg * Math.PI) / 180
  const a = c * Math.cos(h)
  const b = c * Math.sin(h)
  // OKLab → LMS → linear sRGB (Björn Ottosson's matrices)
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3
  const r = 4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_
  const g = -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_
  const bl = -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_
  return `#${hex2(r)}${hex2(g)}${hex2(bl)}`
}

/** Where a session sits in its program's ramp: 0 first, 1 last, the middle for a single one */
const rampPoint = (index: number, count: number) => (count > 1 ? index / (count - 1) : 0.5)

const colorAt = (family: ColorFamily, t: number) =>
  oklchToHex(0.9 - 0.3 * t, 0.14, FAMILY_HUES[family] - FAMILY_WIDTH / 2 + FAMILY_WIDTH * t)

/** The colour of session `index` (0-based) of the `count` coloured sessions of a program */
export const sessionColor = (family: ColorFamily, index: number, count: number) =>
  colorAt(family, rampPoint(index, count))

/** First, middle and last colour of a family, for a legend gradient or a swatch */
export const familyRamp = (family: ColorFamily): string[] =>
  [0, 0.5, 1].map((t) => colorAt(family, t))

/** The whole family as a CSS gradient, light to dark */
export const familyGradient = (family: ColorFamily) =>
  `linear-gradient(90deg, ${familyRamp(family).join(', ')})`

export interface RunColor {
  color: string
  /** Null: no program (no session, or its session or program is gone) */
  programId: string | null
  /** "W2 S1", null without a program */
  label: string | null
  type: SessionType | null
}

export const NO_PROGRAM: RunColor = {
  color: NO_PROGRAM_COLOR,
  programId: null,
  label: null,
  type: null,
}

/** "W2 S1 · Long": where a run sits in its program and its kind; null without a program (#181) */
export const placeAndType = ({ label, type }: RunColor): string | null =>
  label === null
    ? null
    : [label, type && SESSION_TYPE_LABELS[type]].filter((part) => part !== null).join(' · ')

const bySessionOrder = (a: ProgramSession, b: ProgramSession) =>
  a.week - b.week || a.position - b.position

/**
 * The colour and label of every run. A session's colour comes from its rank among its program's
 * sessions that are not rest days (they never get a run, so the ramp is not spent on them),
 * by week, then position; its label is its place (`sessionPlaces`). A run linked to
 * a rest session anyway gets the middle of the ramp.
 */
export function runColors(
  runs: readonly { id: string; sessionId: string | null }[],
  sessions: readonly ProgramSession[],
  programs: readonly Pick<TrainingProgram, 'id' | 'colorFamily'>[],
): Map<string, RunColor> {
  const families = new Map(programs.map((p) => [p.id, p.colorFamily]))
  const bySession = new Map<string, RunColor>()
  const places = sessionPlaces(sessions.filter((s) => families.has(s.programId)))
  const ofProgram = new Map<string, ProgramSession[]>()
  for (const s of sessions) {
    if (!families.has(s.programId)) continue
    const list = ofProgram.get(s.programId)
    if (list) list.push(s)
    else ofProgram.set(s.programId, [s])
  }
  for (const [programId, list] of ofProgram) {
    const family = families.get(programId)!
    const ordered = [...list].sort(bySessionOrder)
    const coloured = ordered.filter((s) => s.type !== 'rest')
    for (const s of ordered) {
      const index = coloured.indexOf(s)
      bySession.set(s.id, {
        color: index < 0 ? colorAt(family, 0.5) : sessionColor(family, index, coloured.length),
        programId,
        label: places.get(s.id)!,
        type: s.type,
      })
    }
  }
  return new Map(runs.map((r) => [r.id, (r.sessionId && bySession.get(r.sessionId)) || NO_PROGRAM]))
}

/**
 * The run filter of the heatmap and History: programs (null is "No program") and session types. Within a list any
 * match counts, and the two lists combine: programs [a, b] with types [long] keeps the long
 * runs of a and b. An empty list leaves that side open, so the empty filter keeps every run.
 */
export interface RunFilter {
  programs: readonly (string | null)[]
  types: readonly SessionType[]
}

export const NO_FILTER: RunFilter = { programs: [], types: [] }

export const isFiltered = (filter: RunFilter) =>
  filter.programs.length > 0 || filter.types.length > 0

export function matchesFilter(color: RunColor, filter: RunFilter): boolean {
  const program = filter.programs.length === 0 || filter.programs.includes(color.programId)
  const type =
    filter.types.length === 0 || (color.type !== null && filter.types.includes(color.type))
  return program && type
}

/** The list with `item` added, or taken out when it is there */
export const toggled = <T>(list: readonly T[], item: T): T[] =>
  list.includes(item) ? list.filter((x) => x !== item) : [...list, item]

/** The ids of the runs the filter keeps, in their given order; a run without a colour is "No program" */
export const filterRuns = (
  runIds: readonly string[],
  colors: ReadonlyMap<string, RunColor>,
  filter: RunFilter,
) => runIds.filter((id) => matchesFilter(colors.get(id) ?? NO_PROGRAM, filter))

export interface FilterOptions {
  /** Programs with runs, with their run count, in the order given */
  programs: { id: string; name: string; family: ColorFamily; count: number }[]
  /** Session types with runs, in the app's type order */
  types: { type: SessionType; label: string; count: number }[]
  /** Runs without a program */
  none: number
}

/** What the filter can offer: only choices that keep at least one run */
export function filterOptions(
  runIds: readonly string[],
  colors: ReadonlyMap<string, RunColor>,
  programs: readonly Pick<TrainingProgram, 'id' | 'name' | 'colorFamily'>[],
): FilterOptions {
  const perProgram = new Map<string, number>()
  const perType = new Map<SessionType, number>()
  let none = 0
  for (const id of runIds) {
    const c = colors.get(id) ?? NO_PROGRAM
    if (c.programId === null) {
      none++
      continue
    }
    perProgram.set(c.programId, (perProgram.get(c.programId) ?? 0) + 1)
    if (c.type) perType.set(c.type, (perType.get(c.type) ?? 0) + 1)
  }
  return {
    programs: programs
      .filter((p) => perProgram.has(p.id))
      .map((p) => ({
        id: p.id,
        name: p.name,
        family: p.colorFamily,
        count: perProgram.get(p.id)!,
      })),
    types: (Object.keys(SESSION_TYPE_LABELS) as SessionType[])
      .filter((t) => perType.has(t))
      .map((t) => ({ type: t, label: SESSION_TYPE_LABELS[t], count: perType.get(t)! })),
    none,
  }
}

/**
 * Time periods for the heatmap and History (#229). A month is a plain integer,
 * `year * 12 + month` (month 0..11, in the phone's time zone), so slider steps, clamping and
 * comparisons are number maths. A period runs from one month to another, both included.
 */

export interface MonthSpan {
  from: number
  to: number
}

/** The months a screen can show: from the oldest run to this month (or a later run) */
export type MonthRange = MonthSpan
export type Period = MonthSpan

export const PERIOD_DEFAULTS = ['6m', '1y', '2y', 'all'] as const
export type PeriodDefault = (typeof PERIOD_DEFAULTS)[number]

/** How many months each default reaches back, this month included */
const DEFAULT_MONTHS: Record<Exclude<PeriodDefault, 'all'>, number> = {
  '6m': 6,
  '1y': 12,
  '2y': 24,
}

export const PERIOD_DEFAULT_LABELS: Record<PeriodDefault, string> = {
  '6m': '6 months',
  '1y': '1 year',
  '2y': '2 years',
  all: 'All',
}

export const isPeriodDefault = (value: unknown): value is PeriodDefault =>
  (PERIOD_DEFAULTS as readonly unknown[]).includes(value)

/** The month a time falls in, in the phone's time zone */
export function monthOf(ms: number): number {
  const d = new Date(ms)
  return d.getFullYear() * 12 + d.getMonth()
}

/** From the oldest run's month to this month, or to the newest run if that is later; null without runs */
export function monthRange(starts: readonly number[], now: number): MonthRange | null {
  if (starts.length === 0) return null
  let from = Infinity
  let to = monthOf(now)
  for (const ms of starts) {
    const month = monthOf(ms)
    if (month < from) from = month
    if (month > to) to = month
  }
  return { from, to }
}

/** A period moved inside the range, keeping from <= to */
export function clampPeriod(period: Period, range: MonthRange): Period {
  const from = Math.min(Math.max(period.from, range.from), range.to)
  const to = Math.min(Math.max(period.to, from), range.to)
  return { from, to }
}

/** The last N months up to the end of the range, or all of it; never before the oldest run */
export function defaultPeriod(setting: PeriodDefault, range: MonthRange): Period {
  if (setting === 'all') return { ...range }
  return clampPeriod({ from: range.to - DEFAULT_MONTHS[setting] + 1, to: range.to }, range)
}

export const samePeriod = (a: Period, b: Period) => a.from === b.from && a.to === b.to

export const inPeriod = (startedAt: number, period: Period) => {
  const month = monthOf(startedAt)
  return month >= period.from && month <= period.to
}

/**
 * Move one handle; it stops at the other one, so the handles never cross and a single month
 * stays possible.
 */
export function moveHandle(period: Period, handle: 'from' | 'to', month: number): Period {
  return handle === 'from'
    ? { from: Math.min(month, period.to), to: period.to }
    : { from: period.from, to: Math.max(month, period.from) }
}

/** "Apr 2020", in English like the rest of the app */
export function monthLabel(month: number): string {
  return new Date(Math.floor(month / 12), month % 12, 1).toLocaleDateString('en-GB', {
    month: 'short',
    year: 'numeric',
  })
}

/** "Jan 2026 – Dec 2026", or "Dec 2026" for a single month */
export function periodLabel(period: Period): string {
  return period.from === period.to
    ? monthLabel(period.from)
    : `${monthLabel(period.from)} – ${monthLabel(period.to)}`
}

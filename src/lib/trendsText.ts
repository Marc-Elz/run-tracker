/** Wording of the Trends screen (#239, #266). Pure. */
import { formatRunCount } from '@/lib/format'
import { monthLabel, monthOf } from '@/lib/runPeriod'
import type { Bucket, EffortBucket } from '@/lib/trends'

/** "16.0 km": one decimal is enough for a total, and keeps the line short */
export const formatTrendKm = (metres: number) => `${(metres / 1000).toFixed(1)} km`

/** "19 Dec", with the weekday if asked, and with the year when it isn't this one */
export function formatTrendDay(ms: number, now: number, weekday = false): string {
  const sameYear = new Date(ms).getFullYear() === new Date(now).getFullYear()
  return new Date(ms).toLocaleDateString('en-GB', {
    ...(weekday ? { weekday: 'short' as const } : {}),
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' as const }),
  })
}

/** "week of 14 Dec", or "Dec 2026" for a month */
export const formatTrendBucket = (start: number, unit: 'week' | 'month', now: number): string =>
  unit === 'week' ? `week of ${formatTrendDay(start, now)}` : monthLabel(monthOf(start))

/** With more months than this, the Julys would push out the years next to them */
const MAX_MONTHS_WITH_JULY = 36

/**
 * The labels under the weeks or months of a graph, '' for none: the month where one begins and the
 * year in January; by month only the half years, and over several years only the years, for room
 */
export function trendAxisLabels(starts: readonly number[], unit: 'week' | 'month'): string[] {
  return starts.map((start, i) => {
    const before = starts[i - 1]
    const date = new Date(start)
    const month = date.getMonth()
    if (before === undefined || new Date(before).getMonth() === month) return ''
    if (month === 0) return String(date.getFullYear())
    if (unit === 'month' && (month !== 6 || starts.length > MAX_MONTHS_WITH_JULY)) return ''
    return date.toLocaleDateString('en-GB', { month: 'short' })
  })
}

/** What a week or month without a value says: it had no runs, or only walks (#266) */
export const noRunningText = (count: number) => (count === 0 ? 'no runs' : 'no running')

/** "24 min": the longest unbroken run of a week or month (#266) */
export function formatLongest({
  longestMs,
  count,
}: Pick<EffortBucket, 'longestMs' | 'count'>): string {
  if (longestMs === 0) return noRunningText(count)
  if (longestMs < 60_000) return 'under 1 min'
  return `${Math.round(longestMs / 60_000)} min`
}

/** One bar of a graph and what is written about it when it is picked */
export interface TrendBar {
  /** Midnight at the start of its week or month */
  start: number
  /** Its height, in the unit of the axis */
  value: number
  text: string
  detail?: string
}

export const distanceBar = ({ start, distanceM, count }: Bucket): TrendBar => ({
  start,
  value: distanceM / 1000,
  text: formatTrendKm(distanceM),
  detail: count === 0 ? 'no runs' : formatRunCount(count, count),
})

export const longestBar = (bucket: EffortBucket): TrendBar => ({
  start: bucket.start,
  value: bucket.longestMs / 60_000,
  text: formatLongest(bucket),
})

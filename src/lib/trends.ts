/**
 * What the Trends screen shows (#239): distance per day, week and month, and the number of weeks
 * in a row with a run. Days are stepped as calendar dates, never by adding 24 hours, so the clock
 * change can't move a run to another day. All in the phone's time zone. Pure.
 */
import type { RunRecord } from '@/lib/db/runRepository'
import { startOfWeek } from '@/lib/historyStats'
import { monthOf, type Period } from '@/lib/runPeriod'
import { realRuns } from '@/lib/testRuns'

/** The cards of the screen, in order, and whether they show until the user chooses */
export const TREND_CARDS = [
  { id: 'calendar', label: 'Calendar and weeks in a row', on: true },
  { id: 'distance', label: 'Distance per week or month', on: true },
] as const
export type TrendCard = (typeof TREND_CARDS)[number]['id']

/** The distance and number of runs of one day, week or month */
export interface Bucket {
  /** Midnight at its start */
  start: number
  distanceM: number
  count: number
}

/** Midnight of the first and of the last day to draw */
export interface DaySpan {
  from: number
  to: number
}

/** More months than this are drawn as months: weekly bars would get too thin */
const MAX_MONTHS_IN_WEEKS = 12

/** The runs that count as running: no test runs (#249) and no bike rides (#258) */
export const trendRuns = (runs: readonly RunRecord[]): RunRecord[] =>
  realRuns(runs).filter((r) => r.activity !== 'ride')

/** Midnight `days` after the day `ms` falls on */
function dayAfter(ms: number, days: number): number {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime()
}

const startOfDay = (ms: number) => dayAfter(ms, 0)
const monthStart = (month: number) => new Date(Math.floor(month / 12), month % 12, 1).getTime()

/**
 * The days of a period in whole weeks, Monday to Sunday, so a week at its edge shows its real
 * distance. It stops at `until`: today, or a later run.
 */
export function trendSpan(period: Period, until: number): DaySpan {
  const lastDay = dayAfter(monthStart(period.to + 1), -1)
  return {
    from: startOfWeek(monthStart(period.from)),
    to: Math.min(dayAfter(startOfWeek(lastDay), 6), startOfDay(until)),
  }
}

function totalsBy(runs: readonly RunRecord[], startOf: (ms: number) => number) {
  const totals = new Map<number, Bucket>()
  for (const run of runs) {
    const start = startOf(run.startedAt)
    const bucket = totals.get(start) ?? { start, distanceM: 0, count: 0 }
    bucket.distanceM += run.distanceM
    bucket.count += 1
    totals.set(start, bucket)
  }
  return (start: number): Bucket => totals.get(start) ?? { start, distanceM: 0, count: 0 }
}

/** Every day of the span, days without runs included */
export function dayTotals(runs: readonly RunRecord[], span: DaySpan): Bucket[] {
  const totalOf = totalsBy(runs, startOfDay)
  const days: Bucket[] = []
  for (let day = span.from; day <= span.to; day = dayAfter(day, 1)) days.push(totalOf(day))
  return days
}

export const bucketUnit = (period: Period): 'week' | 'month' =>
  period.to - period.from < MAX_MONTHS_IN_WEEKS ? 'week' : 'month'

/** Every week, or every month of a longer period, those without runs included */
export function distanceBuckets(
  runs: readonly RunRecord[],
  period: Period,
  span: DaySpan,
): Bucket[] {
  const buckets: Bucket[] = []
  if (bucketUnit(period) === 'week') {
    const totalOf = totalsBy(runs, startOfWeek)
    for (let week = span.from; week <= span.to; week = dayAfter(week, 7)) {
      buckets.push(totalOf(week))
    }
  } else {
    const totalOf = totalsBy(runs, (ms) => monthStart(monthOf(ms)))
    for (let month = period.from; month <= period.to; month++) {
      buckets.push(totalOf(monthStart(month)))
    }
  }
  return buckets
}

/**
 * Weeks in a row with at least one run, up to this week. A week that has no run yet doesn't break
 * the row while it isn't over: then it counts up to last week.
 */
export function weekStreak(runs: readonly RunRecord[], now: number): number {
  const weeks = new Set(runs.map((r) => startOfWeek(r.startedAt)))
  let week = startOfWeek(now)
  if (!weeks.has(week)) week = dayAfter(week, -7)
  let streak = 0
  while (weeks.has(week)) {
    streak += 1
    week = dayAfter(week, -7)
  }
  return streak
}

/** 0 for no distance, else 1 to 4: which quarter of the longest day it falls in */
export function dayLevel(distanceM: number, longestM: number): number {
  if (distanceM <= 0 || longestM <= 0) return 0
  return Math.min(4, Math.ceil((distanceM / longestM) * 4))
}

/** The greatest distance of one day; over all runs, so a square keeps its colour in any period */
export function longestDay(runs: readonly RunRecord[]): number {
  const totalOf = totalsBy(runs, startOfDay)
  return runs.reduce((max, r) => Math.max(max, totalOf(startOfDay(r.startedAt)).distanceM), 0)
}

/** The newest one with a run, picked when a graph opens; the last one when none has */
export function newestWithRuns(buckets: readonly Bucket[]): number {
  for (let i = buckets.length - 1; i >= 0; i--) if (buckets[i]!.count > 0) return i
  return buckets.length - 1
}

/**
 * What the Trends screen shows (#239, #266): distance per day, week and month, running pace and
 * longest unbroken run per week and month, and the number of weeks in a row with a run. Days are stepped as calendar dates, never by adding 24 hours, so the clock
 * change can't move a run to another day. All in the phone's time zone. Pure.
 */
import type { RunRecord } from '@/lib/db/runRepository'
import { startOfWeek } from '@/lib/historyStats'
import type { RunEffort } from '@/lib/runEffort'
import { monthOf, type Period } from '@/lib/runPeriod'
import { paceSecPerKm } from '@/lib/runStats'
import { realRuns } from '@/lib/testRuns'

/** The cards of the screen, in order, and whether they show until the user chooses */
export const TREND_CARDS = [
  { id: 'calendar', label: 'Days with a run', on: true },
  { id: 'pace', label: 'Pace while running', on: true },
  { id: 'longest', label: 'Longest unbroken run', on: true },
  { id: 'distance', label: 'Distance per week or month', on: false },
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

/** The start of the week or month a run falls in, whichever the period is drawn in */
const bucketStart = (period: Period) =>
  bucketUnit(period) === 'week' ? startOfWeek : (ms: number) => monthStart(monthOf(ms))

/** The start of every week, or every month of a longer period, those without runs included */
function bucketStarts(period: Period, span: DaySpan): number[] {
  const starts: number[] = []
  if (bucketUnit(period) === 'week') {
    for (let week = span.from; week <= span.to; week = dayAfter(week, 7)) starts.push(week)
  } else {
    for (let month = period.from; month <= period.to; month++) starts.push(monthStart(month))
  }
  return starts
}

export const distanceBuckets = (
  runs: readonly RunRecord[],
  period: Period,
  span: DaySpan,
): Bucket[] => bucketStarts(period, span).map(totalsBy(runs, bucketStart(period)))

/** The running of one week or month (#266) */
export interface EffortBucket {
  /** Midnight at its start */
  start: number
  /** All runs in it, walks included */
  count: number
  /** Pace while running, null when no run has enough running for a pace */
  runningPace: number | null
  /** Pace of the same runs with their walking, as in History; null together with `runningPace` */
  wholePace: number | null
  longestMs: number
}

/** A run with less running than this says nothing about running pace */
const MIN_RUNNING_MS = 60_000

/** Running pace and longest unbroken run on the same weeks or months as `distanceBuckets` */
export function effortBuckets(
  runs: readonly RunRecord[],
  efforts: ReadonlyMap<string, RunEffort>,
  period: Period,
  span: DaySpan,
): EffortBucket[] {
  const startOf = bucketStart(period)
  const runsByStart = new Map<number, RunRecord[]>()
  for (const run of runs) {
    const start = startOf(run.startedAt)
    runsByStart.set(start, [...(runsByStart.get(start) ?? []), run])
  }
  return bucketStarts(period, span).map((start) => {
    const inBucket = runsByStart.get(start) ?? []
    const running = { ms: 0, metres: 0 }
    const whole = { ms: 0, metres: 0 }
    let longestMs = 0
    for (const run of inBucket) {
      const effort = efforts.get(run.id)
      if (!effort) continue
      longestMs = Math.max(longestMs, effort.longestMs)
      if (effort.runningMs < MIN_RUNNING_MS) continue
      running.ms += effort.runningMs
      running.metres += effort.runningM
      whole.ms += run.elapsedMs
      whole.metres += run.distanceM
    }
    return {
      start,
      count: inBucket.length,
      runningPace: paceSecPerKm(running.ms, running.metres),
      wholePace: paceSecPerKm(whole.ms, whole.metres),
      longestMs,
    }
  })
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

/** The newest one that has something to show, picked when a graph opens; the last when none has */
export function newestWith<T>(items: readonly T[], hasValue: (item: T) => boolean): number {
  for (let i = items.length - 1; i >= 0; i--) if (hasValue(items[i]!)) return i
  return items.length - 1
}

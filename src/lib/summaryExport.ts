/**
 * A compact text summary of one or more runs, as CSV or JSON, to share with chat and analysis
 * tools (#302). Holds no coordinates. What the app doesn't know is left out (JSON) or empty
 * (CSV), never 0. Pure functions, no Vue.
 */
import type { Activity, RunRecord, StoredPoint } from '@/lib/db/runRepository'
import { isKnownPace } from '@/lib/format'
import { paceSecPerKm } from '@/lib/runStats'
import { buildSplits, toSegments, type Split } from '@/lib/runSummary'

/** Bump when a field is renamed, removed or changes meaning */
export const SUMMARY_EXPORT_VERSION = 1
const UNITS = 'metric'

export type SummaryFormat = 'csv' | 'json'

export const SUMMARY_MIME: Record<SummaryFormat, string> = {
  csv: 'text/csv',
  json: 'application/json',
}

/** The fields of a run, named as in the file. Undefined means unknown. */
export interface RunRow {
  id: string
  start_time: string
  activity: Activity
  distance_km: number
  /** The app's Time: without pauses */
  duration_s: number
  /** The app's Moving time: also without standing still */
  moving_s: number
  /** From start to finish, pauses included */
  elapsed_s: number | undefined
  /** The app's Avg pace: over `duration_s` */
  avg_pace_s_per_km: number | undefined
}

export interface SplitRow {
  km: number
  /** Only on a last split shorter than a km */
  distance_km?: number
  pace_s: number | undefined
}

const COLUMNS = [
  'id',
  'start_time',
  'activity',
  'distance_km',
  'duration_s',
  'moving_s',
  'elapsed_s',
  'avg_pace_s_per_km',
] as const satisfies readonly (keyof RunRow)[]

const pad = (n: number) => String(n).padStart(2, '0')
const km = (meters: number) => Number((meters / 1000).toFixed(2))
/** Cut off, not rounded, as the app shows a duration */
const wholeSeconds = (ms: number) => Math.floor(ms / 1000)
/** Unknown whenever the app shows "--:--" */
const pace = (secPerKm: number | null) => (isKnownPace(secPerKm) ? Math.round(secPerKm) : undefined)

const localDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/** "2026-12-30T07:12:00+01:00", in the phone's time zone */
export function isoWithOffset(ms: number): string {
  const d = new Date(ms)
  const offset = -d.getTimezoneOffset()
  const abs = Math.abs(offset)
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  const zone = `${offset < 0 ? '-' : '+'}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  return `${localDate(d)}T${time}${zone}`
}

/** "2026-12-30-071200": the start to the second, so two runs in the same minute differ */
function runId(startedAt: number): string {
  const d = new Date(startedAt)
  return `${localDate(d)}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

export function runRow(run: RunRecord): RunRow {
  return {
    id: runId(run.startedAt),
    start_time: isoWithOffset(run.startedAt),
    activity: run.activity ?? 'run',
    distance_km: km(run.distanceM),
    duration_s: wholeSeconds(run.elapsedMs),
    moving_s: wholeSeconds(run.movingMs),
    elapsed_s: run.finishedAt === null ? undefined : wholeSeconds(run.finishedAt - run.startedAt),
    avg_pace_s_per_km: pace(paceSecPerKm(run.elapsedMs, run.distanceM)),
  }
}

export const splitRow = (split: Split): SplitRow => ({
  km: split.km,
  ...(split.partial ? { distance_km: km(split.distanceM) } : {}),
  pace_s: pace(split.paceSecPerKm),
})

/**
 * One row per run, without splits. The version and units are columns, as a comment line above
 * the header breaks many CSV readers. No value holds free text, so nothing needs quoting.
 */
export function summaryCsv(runs: readonly RunRecord[]): string {
  const lines = runs.map((run) => {
    const row = runRow(run)
    return [...COLUMNS.map((c) => row[c] ?? ''), SUMMARY_EXPORT_VERSION, UNITS].join(',')
  })
  return [[...COLUMNS, 'export_version', 'units'].join(','), ...lines, ''].join('\n')
}

/** Runs done between two progress reports, which also let the screen update */
const BATCH = 10

export interface SummaryJsonOptions {
  onProgress?: (done: number, total: number) => void
  /** Asked before every run: true ends the work early, as when the sheet is closed */
  stopped?: () => boolean
}

/**
 * Every run with its splits per km, which are worked out from its GPS points. Null when stopped.
 * Fails as a whole when a run can't be read: a file that misses a run would go unnoticed.
 */
export async function summaryJson(
  runs: readonly RunRecord[],
  loadPoints: (runId: string) => Promise<StoredPoint[]>,
  { onProgress, stopped }: SummaryJsonOptions = {},
): Promise<string | null> {
  const rows: (RunRow & { splits: SplitRow[] })[] = []
  for (const run of runs) {
    if (stopped?.()) return null
    const segments = toSegments(await loadPoints(run.id), run.segment)
    rows.push({ ...runRow(run), splits: buildSplits(segments).map(splitRow) })
    if (rows.length % BATCH === 0 && rows.length < runs.length) {
      onProgress?.(rows.length, runs.length)
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  }
  if (stopped?.()) return null
  // JSON.stringify leaves out undefined values
  return JSON.stringify({ export_version: SUMMARY_EXPORT_VERSION, units: UNITS, runs: rows })
}

/** "run-summary-2026-12-30-071200.csv", after the run's start, or the export time for several */
export const summaryFileName = (at: number, format: SummaryFormat) =>
  `run-summary-${runId(at)}.${format}`

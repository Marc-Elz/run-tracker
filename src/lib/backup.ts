import type { RunRecord, StoredPoint } from '@/lib/db/runRepository'
import type { RunStep } from '@/lib/stepProgress'
import type { RunPause } from '@/lib/runPauses'
import {
  checkProgram,
  checkSession,
  checkSteps,
  TrainingError,
  SESSION_TYPES,
  STEP_KINDS,
  TARGET_KINDS,
  dayNumber,
  type ImportedProgram,
  type ProgramBundle,
  type ProgramSession,
  type SessionStep,
  type TrainingProgram,
} from '@/lib/training'
import { isColorFamily } from '@/lib/trainingColors'
import {
  programLabel,
  runLabel,
  sessionLabel,
  type BackupProblem,
  type ProblemCause,
} from '@/lib/backupResult'

/**
 * The backup file, version 2. One JSON object:
 *   { format: 'run-tracker-backup', version: 2, exportedAt: <epoch ms>,
 *     runs: [{ run: RunRecord, points: StoredPoint[], steps?: RunStep[], pauses?: RunPause[] }],
 *     programs: [{ program: TrainingProgram, sessions: ProgramSession[], steps: SessionStep[],
 *                  skipped?: string[] }] }
 * Only finished runs are in it. Field names are the ones of those types; times are UTC epoch
 * milliseconds. A run's `sessionId` (#40) links it to a session in `programs`; files made before
 * it have no `sessionId`, which reads as null, as does an unusable one (#277).
 * A run's `steps` (#101) are the session steps as run; files made before them have none, which
 * reads as an empty list. A run's `pauses` (#154) are its auto-pauses, written only when it has
 * some; missing reads as none. A program's `skipped`
 * (#102) lists its skipped session ids; files made before it have none, which reads as no skips.
 * A run's `recordingLostAt` (#81) marks where recording stopped early; files made before it have
 * none, which reads as null, and older apps ignore it. A program's `colorFamily` (#209, 0..3) is
 * its colour on the heatmap; it is always written, and a missing or invalid one reads as null,
 * which the restore turns into the least-used family on the phone. Older apps ignore it.
 * A run's `source` (#228) is 'gpx' for a run imported from a GPX file; it is written only for
 * those, and a missing or unknown one reads as a recorded run. Older apps ignore it.
 * A run's `test` (#249) is true for a run marked as a test run; it is written only for those, and
 * anything else reads as a real run. Older apps ignore it.
 * A run's `activity` (#258) is 'ride' for a run marked as a bike ride; it is written only for
 * those, and a missing or unknown one reads as a run. Older apps ignore it.
 * Version 1 is the same without `programs`, and is
 * still read. The sync to the
 * home server (#24) builds on this format, so a change that old files cannot satisfy needs a new
 * `version`.
 */
export const BACKUP_FORMAT = 'run-tracker-backup'
export const BACKUP_VERSION = 2

export interface BackupRun {
  run: RunRecord
  points: StoredPoint[]
  /** Session steps as run (#101); missing means none */
  steps?: RunStep[]
  /** Auto-pauses (#154); missing means none */
  pauses?: RunPause[]
}

export interface ParsedBackup {
  runs: BackupRun[]
  programs: ProgramBundle[]
  /** Runs and programs that were left out, and runs kept without their session link (#281) */
  problems: ParsedProblem[]
}

/** `id` is the run's or program's own id when it can be read, to look it up on the phone */
export type ParsedProblem = BackupProblem & { id?: string }

/** The file as a whole cannot be used; the message says why in words for the user. */
export class BackupError extends Error {}

const pad = (n: number) => String(n).padStart(2, '0')

/** Local date, "2026-10-28" */
const localDay = (now: number) => {
  const d = new Date(now)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/**
 * Changes whenever a backup of these runs and programs would differ: a run added, deleted,
 * renamed, linked, marked as a test run or given another activity, a program added, deleted or
 * changed anywhere inside (its `updatedAt` moves on every
 * write), or a new day. Saved runs do not otherwise change, so an equal key means the same file
 * content. The time of day is left out (it is in the file name), so a file built a few minutes
 * ago is still used again.
 */
export const backupKey = (now: number, runs: RunRecord[], programs: TrainingProgram[]) =>
  JSON.stringify([
    localDay(now),
    runs.map((r) => [
      r.id,
      r.name,
      r.finishedAt,
      r.distanceM,
      r.movingMs,
      r.sessionId,
      r.test,
      r.activity,
    ]),
    programs.map((p) => [p.id, p.updatedAt]),
  ])

/**
 * "run-tracker-backup-2026-10-28-1430.json", local date and time: two backups saved to Downloads
 * on one day get their own names (#220)
 */
export function backupFileName(now: number): string {
  const d = new Date(now)
  return `run-tracker-backup-${localDay(now)}-${pad(d.getHours())}${pad(d.getMinutes())}.json`
}

/**
 * The file as pieces that join to one JSON text: header, one piece per run (with its separator),
 * the switch to programs, one piece per program, footer. Writing them one by one keeps a large
 * backup from ever being one huge string.
 */
export const backupHeader = (now: number) =>
  `{"format":"${BACKUP_FORMAT}","version":${BACKUP_VERSION},"exportedAt":${now},"runs":[`
export const backupRunPiece = (entry: BackupRun, index: number) =>
  (index > 0 ? ',' : '') + JSON.stringify(entry)
export const BACKUP_PROGRAMS_START = '],"programs":['
export const backupProgramPiece = (bundle: ProgramBundle, index: number) =>
  (index > 0 ? ',' : '') + JSON.stringify(bundle)
export const BACKUP_FOOTER = ']}'

/** The file text for these runs and programs (compact: a backup of many runs is large). */
export function buildBackup(runs: BackupRun[], programs: ProgramBundle[], now: number): string {
  return (
    backupHeader(now) +
    runs.map(backupRunPiece).join('') +
    BACKUP_PROGRAMS_START +
    programs.map(backupProgramPiece).join('') +
    BACKUP_FOOTER
  )
}

type Json = Record<string, unknown>
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isCount = (v: unknown): v is number => isNumber(v) && Number.isInteger(v) && v >= 0
const isNonNegative = (v: unknown): v is number => isNumber(v) && v >= 0
const optionalNumber = (v: unknown) => v === undefined || isNumber(v)
const isId = (v: unknown): v is string => typeof v === 'string' && v !== ''
const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== ''
const isTextOrNull = (v: unknown): v is string | null => v === null || typeof v === 'string'
const isNumberOrNull = (v: unknown): v is number | null => v === null || isNumber(v)
const isWhole = (v: unknown, min: number): v is number => isCount(v) && v >= min
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T =>
  (list as readonly unknown[]).includes(v)

const isLat = (v: unknown): v is number => isNumber(v) && v >= -90 && v <= 90
const isLon = (v: unknown): v is number => isNumber(v) && v >= -180 && v <= 180

/**
 * A run's steps or pauses: none when the field is missing, null when any item is bad or a
 * position repeats
 */
function toPositioned<T extends { position: number }>(
  raw: unknown,
  parseOne: (item: unknown) => T | null,
): T[] | null {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) return null
  const items = raw.map(parseOne)
  if (items.some((i) => i === null)) return null
  const positions = new Set(items.map((i) => i!.position))
  return positions.size === items.length ? (items as T[]) : null
}

function toPoint(raw: unknown): StoredPoint | null {
  if (!isObject(raw)) return null
  const { lat, lon, timestamp, segment, accuracy, altitude, speed } = raw
  if (!isLat(lat) || !isLon(lon)) return null
  if (!isNumber(timestamp) || !isCount(segment)) return null
  if (!optionalNumber(accuracy) || !optionalNumber(altitude) || !optionalNumber(speed)) return null
  const point: StoredPoint = { segment, timestamp, lat, lon }
  if (accuracy !== undefined) point.accuracy = accuracy as number
  if (altitude !== undefined) point.altitude = altitude as number
  if (speed !== undefined) point.speed = speed as number
  return point
}

function toRun(raw: unknown): RunRecord | null {
  if (!isObject(raw)) return null
  const { id, name, startedAt, finishedAt, elapsedMs, segment, movingMs, distanceM } = raw
  const { sessionId, recordingLostAt, source, test, activity } = raw
  if (typeof id !== 'string' || id === '') return null
  if (recordingLostAt !== undefined && recordingLostAt !== null && !isNumber(recordingLostAt))
    return null
  if (name !== null && typeof name !== 'string') return null
  if (!isNumber(startedAt) || !isNumber(finishedAt)) return null
  if (!isCount(segment)) return null
  if (!isNonNegative(elapsedMs) || !isNonNegative(movingMs) || !isNonNegative(distanceM))
    return null
  return {
    id,
    name,
    status: 'finished',
    startedAt,
    finishedAt,
    elapsedMs,
    segment,
    segmentStartedAt: null,
    movingMs,
    distanceM,
    // An unusable link is dropped: it never costs the run (#277)
    sessionId: isId(sessionId) ? sessionId : null,
    recordingLostAt: isNumber(recordingLostAt) ? recordingLostAt : null,
    ...(source === 'gpx' ? { source } : {}),
    ...(test === true ? { test } : {}),
    ...(activity === 'ride' ? { activity } : {}),
  }
}

const RUN_STEP_KINDS = STEP_KINDS.filter((k) => k !== 'repeat')
const isRoundOrNull = (v: unknown) => v === null || isWhole(v, 1)

function toRunStep(raw: unknown): RunStep | null {
  if (!isObject(raw)) return null
  const { position, kind, targetKind, targetValue, paceMin, paceMax } = raw
  const { repetition, repetitions, startedElapsedMs, startedDistanceM } = raw
  const { endedElapsedMs, endedDistanceM, bonus } = raw
  if (!isCount(position) || !oneOf(RUN_STEP_KINDS, kind) || !oneOf(TARGET_KINDS, targetKind)) {
    return null
  }
  if (![targetValue, paceMin, paceMax].every(isNumberOrNull)) return null
  if (!isRoundOrNull(repetition) || !isRoundOrNull(repetitions)) return null
  if (!isNonNegative(startedElapsedMs) || !isNonNegative(startedDistanceM)) return null
  // Only a step of a bonus round has it (#285); older files have none
  if (bonus !== undefined && (!isCount(bonus) || bonus < 1)) return null
  const endOk = (v: unknown) => v === null || isNonNegative(v)
  if (!endOk(endedElapsedMs) || !endOk(endedDistanceM)) return null
  return {
    position,
    kind,
    targetKind,
    targetValue: targetValue as number | null,
    paceMin: paceMin as number | null,
    paceMax: paceMax as number | null,
    repetition: repetition as number | null,
    repetitions: repetitions as number | null,
    startedElapsedMs,
    startedDistanceM,
    endedElapsedMs: endedElapsedMs as number | null,
    endedDistanceM: endedDistanceM as number | null,
    ...(bonus === undefined ? {} : { bonus }),
  }
}

function toRunPause(raw: unknown): RunPause | null {
  if (!isObject(raw)) return null
  const { position, kind, startedAt, endedAt, startedElapsedMs, lat, lon } = raw
  // Only auto-pauses are stored and shown so far: a manual one would be kept but never seen
  if (!isCount(position) || kind !== 'auto') return null
  // A finished run's pauses are all closed, never before they started
  if (!isNumber(startedAt) || !isNumber(endedAt) || endedAt < startedAt) return null
  if (!isNonNegative(startedElapsedMs)) return null
  const spot = (lat === null && lon === null) || (isLat(lat) && isLon(lon))
  if (!spot) return null
  return {
    position,
    kind,
    startedAt,
    endedAt,
    startedElapsedMs,
    lat: lat as number | null,
    lon: lon as number | null,
  }
}

/** The result of a `lib/training` check, or null when the check refuses it */
function obeys<T>(check: () => T): T | null {
  try {
    return check()
  } catch (err) {
    if (err instanceof TrainingError) return null
    throw err
  }
}

function toProgram(raw: unknown): ImportedProgram | null {
  if (!isObject(raw)) return null
  const { id, name, goal, weeks, startDate, createdAt, updatedAt, colorFamily } = raw
  if (!isId(id) || !isText(name) || !isTextOrNull(goal) || !isWhole(weeks, 1)) return null
  if (startDate !== null && (typeof startDate !== 'string' || dayNumber(startDate) === null)) {
    return null
  }
  if (!isNumber(createdAt) || !isNumber(updatedAt)) return null
  // The same rules as a program entered in the app (weeks, lengths, trimming)
  const checked = obeys(() => checkProgram({ name, goal, weeks, startDate }))
  const family = isColorFamily(colorFamily) ? colorFamily : null
  return checked && { id, ...checked, colorFamily: family, createdAt, updatedAt }
}

function toSession(raw: unknown, program: ImportedProgram): ProgramSession | null {
  if (!isObject(raw)) return null
  const { id, programId, week, position, type, title, notes } = raw
  if (!isId(id) || programId !== program.id) return null
  if (!isWhole(week, 1) || week > program.weeks || !isNumber(position)) return null
  // An empty title is allowed: the session is then named from its steps (#143)
  if (!oneOf(SESSION_TYPES, type) || typeof title !== 'string' || !isTextOrNull(notes)) return null
  const checked = obeys(() => checkSession({ week, type, title, notes }, program.weeks))
  return checked && { id, programId, position, ...checked }
}

function toStep(raw: unknown, sessionIds: Set<string>): SessionStep | null {
  if (!isObject(raw)) return null
  const { id, sessionId, position, kind, targetKind, targetValue, paceMin, paceMax } = raw
  const { repetitions, span } = raw
  if (!isId(id) || typeof sessionId !== 'string' || !sessionIds.has(sessionId)) return null
  if (!isNumber(position) || !oneOf(STEP_KINDS, kind) || !oneOf(TARGET_KINDS, targetKind)) {
    return null
  }
  if (![targetValue, paceMin, paceMax, repetitions, span].every(isNumberOrNull)) return null
  return {
    id,
    sessionId,
    position,
    kind,
    targetKind,
    targetValue: targetValue as number | null,
    paceMin: paceMin as number | null,
    paceMax: paceMax as number | null,
    repetitions: repetitions as number | null,
    span: span as number | null,
  }
}

/** Why a program is left out */
interface Refusal {
  cause: ProblemCause
  reason: string
}
const refuse = (cause: ProblemCause, reason: string): Refusal => ({ cause, reason })

/**
 * A program with valid sessions and steps, or why it is refused. `seen` holds the ids of the programs,
 * sessions and steps accepted so far: an id used twice in one file would make the import fail on
 * the phone, so that program is left out instead.
 */
function toBundle(raw: unknown, seen: Set<string>): ProgramBundle | Refusal {
  if (!isObject(raw) || !Array.isArray(raw.sessions) || !Array.isArray(raw.steps)) {
    return refuse('details', "Its sessions or steps can't be read.")
  }
  const program = toProgram(raw.program)
  if (program === null) {
    return refuse('details', 'Its name, goal, number of weeks or a date is not valid.')
  }
  const sessions = raw.sessions.map((s) => toSession(s, program))
  const badSession = sessions.indexOf(null)
  if (badSession >= 0) {
    const bad: unknown = raw.sessions[badSession]
    return isObject(bad) && !isId(bad.id)
      ? refuse('session-id', `${sessionLabel(bad)} has no id.`)
      : refuse('session', `${sessionLabel(bad)} can't be read.`)
  }
  const sessionIds = new Set((sessions as ProgramSession[]).map((s) => s.id))
  const steps = raw.steps.map((s) => toStep(s, sessionIds))
  const badStep = steps.indexOf(null)
  if (badStep >= 0) {
    const bad: unknown = raw.steps[badStep]
    const owner = sessions.find((s) => isObject(bad) && s?.id === bad.sessionId)
    return refuse(
      'session',
      owner ? `${sessionLabel(owner)} has a step that can't be read.` : 'A step has no session.',
    )
  }
  const bundle: ProgramBundle = {
    program,
    sessions: sessions as ProgramSession[],
    steps: steps as SessionStep[],
  }
  // Skips of sessions that are not in this program are dropped, not a reason to reject it
  if (Array.isArray(raw.skipped)) {
    const skipped = [...new Set(raw.skipped)].filter(
      (id): id is string => typeof id === 'string' && sessionIds.has(id),
    )
    if (skipped.length > 0) bundle.skipped = skipped
  }
  const ids = [program.id, ...bundle.sessions.map((s) => s.id), ...bundle.steps.map((s) => s.id)]
  if (new Set(ids).size !== ids.length || ids.some((id) => seen.has(id))) {
    return refuse('ids', 'It uses an id twice, or the same ids as another program in the file.')
  }
  for (const session of bundle.sessions) {
    const own = bundle.steps
      .filter((s) => s.sessionId === session.id)
      .sort((a, b) => a.position - b.position)
    if (obeys(() => checkSteps(own)) === null) {
      return refuse('session', `${sessionLabel(session)} has steps that don't fit together.`)
    }
  }
  for (const id of ids) seen.add(id)
  return bundle
}

/**
 * One run of the file, `index` being its place in it. A run that can't be read is null with the
 * problem; one whose session link is unusable is kept without it, and has a problem too.
 */
export function readRun(
  raw: unknown,
  index: number,
): { entry: BackupRun | null; problem: ParsedProblem | null } {
  const entry = isObject(raw) ? raw : {}
  const rawRun = isObject(entry.run) ? entry.run : {}
  const problem = (cause: ProblemCause, reason: string): ParsedProblem => ({
    kind: 'run',
    label: runLabel(rawRun, index),
    reason,
    cause,
    ...(isId(rawRun.id) ? { id: rawRun.id } : {}),
  })
  const leftOut = (reason: string) => ({ entry: null, problem: problem('details', reason) })

  const run = rawRun.status === 'finished' ? toRun(rawRun) : null
  if (run === null) return leftOut('Its name, date, time or distance is not valid.')
  const points = Array.isArray(entry.points) ? entry.points.map(toPoint) : null
  if (points === null || points.some((p) => p === null)) {
    return leftOut("Its GPS track can't be read.")
  }
  const steps = toPositioned(entry.steps, toRunStep)
  if (steps === null) return leftOut("Its training steps can't be read.")
  const pauses = toPositioned(entry.pauses, toRunPause)
  if (pauses === null) return leftOut("Its auto-pauses can't be read.")

  const { sessionId } = rawRun
  const badLink = sessionId !== undefined && sessionId !== null && !isId(sessionId)
  return {
    entry: { run, points: points as StoredPoint[], steps, pauses },
    problem: badLink ? problem('link', "The link to its training session can't be read.") : null,
  }
}

/** One program of the file, like `readRun`; `seen` as in `toBundle` */
export function readProgram(
  raw: unknown,
  index: number,
  seen: Set<string>,
): { bundle: ProgramBundle | null; problem: ParsedProblem | null } {
  const result = toBundle(raw, seen)
  if (!('reason' in result)) return { bundle: result, problem: null }
  const program = isObject(raw) && isObject(raw.program) ? raw.program : {}
  const label = programLabel(program, index)
  const id = isId(program.id) ? { id: program.id } : {}
  return { bundle: null, problem: { kind: 'program', label, ...result, ...id } }
}

/**
 * Read a backup file. Throws `BackupError` when the file as a whole is not usable (not JSON, not
 * ours, from a newer app, or holding a run that never finished); a single malformed run or
 * program is left out and named instead. Nothing is written here.
 */
export function parseBackup(text: string): ParsedBackup {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new BackupError('This file is not a Run Tracker backup (it is not valid JSON).')
  }
  if (!isObject(data) || data.format !== BACKUP_FORMAT || !Array.isArray(data.runs)) {
    throw new BackupError('This file is not a Run Tracker backup.')
  }
  if (!isCount(data.version) || data.version < 1) {
    throw new BackupError('This backup has no valid version.')
  }
  if (data.version > BACKUP_VERSION) {
    throw new BackupError(
      'This backup was made by a newer version of the app. Update the app first.',
    )
  }
  // After the version: a newer app may store programs differently
  if (data.programs !== undefined && !Array.isArray(data.programs)) {
    throw new BackupError('This backup is damaged: its training programs cannot be read.')
  }

  const runs: BackupRun[] = []
  const problems: ParsedProblem[] = []
  for (const [i, raw] of data.runs.entries()) {
    const status = isObject(raw) && isObject(raw.run) ? raw.run.status : undefined
    if (status === 'running' || status === 'paused') {
      throw new BackupError(
        'This backup contains a run that was never finished, so it was not restored.',
      )
    }
    const { entry, problem } = readRun(raw, i)
    if (entry) runs.push(entry)
    if (problem) problems.push(problem)
  }

  const programs: ProgramBundle[] = []
  const seen = new Set<string>()
  for (const [i, raw] of ((data.programs as unknown[] | undefined) ?? []).entries()) {
    const { bundle, problem } = readProgram(raw, i, seen)
    if (bundle) programs.push(bundle)
    if (problem) problems.push(problem)
  }
  return { runs, programs, problems }
}

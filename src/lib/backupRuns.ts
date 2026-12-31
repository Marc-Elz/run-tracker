import {
  BACKUP_FOOTER,
  BACKUP_PROGRAMS_START,
  backupFileName,
  backupHeader,
  backupKey,
  backupProgramPiece,
  backupRunPiece,
  parseBackup,
  readProgram,
  readRun,
} from '@/lib/backup'
import type { BackupProblem } from '@/lib/backupResult'
import type { RunRecord, StoredPoint } from '@/lib/db/runRepository'
import type { RunStep } from '@/lib/stepProgress'
import type { RunPause } from '@/lib/runPauses'
import type { ProgramBundle, TrainingProgram } from '@/lib/training'
import type { ImportOutcome } from '@/lib/db/trainingRepository'
import { cacheFileExists, reshareFile, shareFile, writeCacheFile } from '@/lib/shareRun'
import { saveToDownloads, savesNatively } from '@/lib/saveToDownloads'

/** Runs come from the run store, programs from the training store (see `stores/backup.ts`) */
export interface BackupSource {
  listFinished(): Promise<RunRecord[]>
  loadPoints(runId: string): Promise<StoredPoint[]>
  loadRunSteps(runId: string): Promise<RunStep[]>
  loadPauses(runId: string): Promise<RunPause[]>
  /** Enough to decide whether the last file can be shared again */
  listPrograms(): Promise<TrainingProgram[]>
  /** Everything inside the programs, read only when a new file is built */
  exportPrograms(): Promise<ProgramBundle[]>
}

export interface BackupTarget {
  importRun(
    run: RunRecord,
    points: StoredPoint[],
    steps: RunStep[],
    pauses: RunPause[],
  ): Promise<boolean>
  importProgram(bundle: ProgramBundle): Promise<ImportOutcome>
  /** Whether an item the file can't give is on this phone anyway */
  getRun(id: string): Promise<RunRecord | null>
  getProgram(id: string): Promise<TrainingProgram | null>
}

export interface RestoreResult {
  added: number
  /** Already on this phone, left as they are */
  skipped: number
  programsAdded: number
  programsSkipped: number
  /**
   * Runs, programs and sessions left out (malformed, or a program whose ids clash with others here), and
   * runs restored without their session link
   */
  problems: BackupProblem[]
}

export type Progress = (done: number, total: number) => void

/** What a restore gets from a piece: all but the first start with their separator */
const readBack = (piece: string): unknown =>
  JSON.parse(piece.startsWith(',') ? piece.slice(1) : piece)

/**
 * The pieces of a backup of all finished runs, oldest first, loading each run's points as it
 * goes, then the programs. Progress counts runs only: the programs are small. Every piece is read
 * back as a restore would, and `onProblem` hears what would not survive one (#281); it is written
 * all the same.
 */
export async function* backupPieces(
  runs: RunRecord[],
  source: BackupSource,
  now: number,
  onProgress?: Progress,
  onProblem?: (problem: BackupProblem) => void,
): AsyncGenerator<string> {
  yield backupHeader(now)
  let done = 0
  for (const run of [...runs].reverse()) {
    const points = await source.loadPoints(run.id)
    const steps = await source.loadRunSteps(run.id)
    const pauses = await source.loadPauses(run.id)
    // Pauses only when there are some, so a run without them reads as before (#154)
    const entry = { run, points, steps, ...(pauses.length > 0 ? { pauses } : {}) }
    const piece = backupRunPiece(entry, done)
    const { problem } = readRun(readBack(piece), done)
    if (problem) onProblem?.(problem)
    yield piece
    done++
    onProgress?.(done, runs.length)
  }
  yield BACKUP_PROGRAMS_START
  const seen = new Set<string>()
  for (const [i, bundle] of (await source.exportPrograms()).entries()) {
    const piece = backupProgramPiece(bundle, i)
    for (const problem of readProgram(readBack(piece), i, seen).problems) onProblem?.(problem)
    yield piece
  }
  yield BACKUP_FOOTER
}

/** A backup file already written to the cache, to use again while nothing has changed. */
export interface PreparedBackup {
  key: string
  fileName: string
  uri: string
  /** Kept with the file, so sharing it again warns again */
  problems: BackupProblem[]
}

/** Share opens the share sheet; downloads saves to the phone's Download folder (#220) */
export type BackupDestination = 'share' | 'downloads'

export interface BackupOutcome {
  /** How many runs and programs the backup holds (both 0: nothing to back up) */
  runs: number
  programs: number
  prepared: PreparedBackup | null
  /** The name the file got in the phone's Download folder; null when not saved there */
  savedAs: string | null
  /** What is in the file but can't be restored from it as it is (#281) */
  problems: BackupProblem[]
}

const BACKUP_MIME = 'application/json'

/**
 * Share a backup of all finished runs and all training programs, or save it to Downloads. With
 * the result of an earlier call and no change since, the file written then is used again instead
 * of being built again. In the browser both destinations download the file.
 */
export async function backUpRuns(
  source: BackupSource,
  now = Date.now(),
  onProgress?: Progress,
  previous: PreparedBackup | null = null,
  destination: BackupDestination = 'share',
): Promise<BackupOutcome> {
  const runs = await source.listFinished()
  const programs = await source.listPrograms()
  const counts = { runs: runs.length, programs: programs.length }
  if (runs.length === 0 && programs.length === 0)
    return { ...counts, prepared: null, savedAs: null, problems: [] }
  const fileName = backupFileName(now)
  const key = backupKey(now, runs, programs)
  const problems: BackupProblem[] = []
  const pieces = () => backupPieces(runs, source, now, onProgress, (p) => problems.push(p))

  if (destination === 'share' || !savesNatively()) {
    if (previous?.key === key && (await reshareFile(previous.fileName, previous.uri))) {
      return { ...counts, prepared: previous, savedAs: null, problems: previous.problems }
    }
    const uri = await shareFile(fileName, pieces(), BACKUP_MIME)
    const prepared = uri === null ? null : { key, fileName, uri, problems }
    return { ...counts, prepared, savedAs: null, problems }
  }

  const reuse =
    previous !== null && previous.key === key && (await cacheFileExists(previous.fileName))
  const prepared = reuse
    ? previous
    : { key, fileName, uri: await writeCacheFile(fileName, pieces()), problems }
  // Saved under the current time even when the cache file is an earlier one
  const savedAs = await saveToDownloads(prepared.fileName, fileName, BACKUP_MIME)
  return { ...counts, prepared, savedAs, problems: prepared.problems }
}

/**
 * Add the runs and programs of a backup file that this phone does not have. Throws `BackupError`
 * before writing anything when the file is unusable; a run or program that already exists is
 * never overwritten. A program whose session or step ids belong to something else on this phone
 * (only possible with a hand-edited file) is left out and named, and the rest goes on. A storage
 * failure stops the restore, for programs as for runs, so it is reported as a failure and not as
 * a damaged file. A run keeps its session link only when that session is on the phone and has
 * no run yet.
 */
export async function restoreRuns(
  target: BackupTarget,
  text: string,
  onProgress?: Progress,
): Promise<RestoreResult> {
  const parsed = parseBackup(text)
  const clashes: BackupProblem[] = []
  const outcomes = new Map<string, ImportOutcome>()
  // Programs first, so the session a run is linked to is there when the run comes in
  let programsAdded = 0
  let programsSkipped = 0
  for (const bundle of parsed.programs) {
    const outcome = await target.importProgram(bundle)
    outcomes.set(bundle.program.id, outcome)
    if (outcome === 'added') programsAdded++
    else if (outcome === 'exists') programsSkipped++
    else {
      clashes.push({
        kind: 'program',
        label: bundle.program.name,
        reason: 'Its sessions or steps already belong to another program on this phone.',
        cause: 'ids',
      })
    }
  }
  let added = 0
  let skipped = 0
  const skippedIds = new Set<string>()
  for (const { run, points, steps = [], pauses = [] } of parsed.runs) {
    if (await target.importRun(run, points, steps, pauses)) added++
    else {
      skipped++
      skippedIds.add(run.id)
    }
    onProgress?.(added + skipped, parsed.runs.length)
  }
  // A run that was already here keeps the link it has, whatever the file says
  const problems: BackupProblem[] = []
  for (const { id, ...problem } of parsed.problems) {
    if (problem.cause === 'link') {
      if (id === undefined || !skippedIds.has(id)) problems.push(problem)
      continue
    }
    if (problem.kind === 'session') {
      // Only matters for its program: untouched when it was already here, and when the whole
      // program clashed that is already named
      const outcome = id === undefined ? undefined : outcomes.get(id)
      if (outcome !== 'clash') {
        problems.push(outcome === 'exists' ? { ...problem, onPhone: true } : problem)
      }
      continue
    }
    const isRun = problem.kind === 'run'
    const found =
      id === undefined ? null : await (isRun ? target.getRun(id) : target.getProgram(id))
    if (found === null) {
      problems.push(problem)
      continue
    }
    problems.push({ ...problem, onPhone: true })
    if (isRun) skipped++
    else programsSkipped++
  }
  return { added, skipped, programsAdded, programsSkipped, problems: [...problems, ...clashes] }
}

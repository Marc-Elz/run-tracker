import type { TrackPoint } from '@/lib/geo'
import type { RouteOverview } from '@/lib/routeOverview'
import type { RunEffort } from '@/lib/runEffort'
import type { RunStep } from '@/lib/stepProgress'
import type { RunPause } from '@/lib/runPauses'

export type StoredRunStatus = 'running' | 'paused' | 'finished'

/** A run as saved; distance and moving time are a cache, the raw points are the truth */
export interface RunRecord {
  /** UUID made on the phone, so the run keeps its identity when synced later */
  id: string
  /** The user's name for the run, null while it has none */
  name: string | null
  status: StoredRunStatus
  startedAt: number
  finishedAt: number | null
  /** Time banked from closed segments; excludes pauses */
  elapsedMs: number
  /** Index of the last segment opened (start = 0, +1 per resume), with or without fixes */
  segment: number
  /** Start of the open segment while running, otherwise null */
  segmentStartedAt: number | null
  movingMs: number
  distanceM: number
  /** The training session the run was started from (#40), null for a free run */
  sessionId: string | null
  /**
   * Phone clock, ms: the last stored fix of a run the app was killed in while it was recording
   * (#81), so the summary can say recording stopped early. Null when nothing was lost.
   */
  recordingLostAt: number | null
  /** Where the run came from (#228): 'gpx' when imported from a GPX file, absent when recorded */
  source?: RunSource
  /** Marked as a test run (#249), so it never counts as training; absent on a real run */
  test?: true
  /** 'ride' when marked as a bike ride (#258), absent on a run */
  activity?: Exclude<Activity, 'run'>
}

/** What a saved run can be marked as (#258) */
export type Activity = 'run' | 'ride'

/** The only source besides recording in the app; a recorded run has no `source` */
export type RunSource = 'gpx'

export interface StoredPoint extends TrackPoint {
  segment: number
}

export interface RunRepository {
  /**
   * Resolves with the session link as stored: null when the run's session no longer exists, so
   * a link problem never stops a run from being saved. A session may have several runs (#116).
   */
  createRun(run: RunRecord): Promise<string | null>
  updateRun(run: RunRecord): Promise<void>
  addPoint(runId: string, segment: number, point: TrackPoint): Promise<void>
  /** Sets or clears (null) the name; the rest of the run is untouched */
  renameRun(id: string, name: string | null): Promise<void>
  /** Marks the run as a test run (#249), or as a real one; throws when the run does not exist */
  setTestRun(id: string, test: boolean): Promise<void>
  /** Marks the run as a run or a bike ride (#258); throws when the run does not exist */
  setActivity(id: string, activity: Activity): Promise<void>
  /** Deletes the run, its points, its steps and its pauses */
  deleteRun(id: string): Promise<void>
  /** Runs that never got to Stop, newest first */
  findUnfinished(): Promise<RunRecord[]>
  /** One run, or null when there is none with this id */
  getRun(id: string): Promise<RunRecord | null>
  /** Finished runs, newest first */
  listFinished(): Promise<RunRecord[]>
  /** Points of a run in recording order */
  loadPoints(runId: string): Promise<StoredPoint[]>
  /**
   * Store a finished run with its name, all its points, its steps and its pauses as one unit,
   * points in the given order. Returns false and writes nothing when a run with this id already
   * exists. The session link is kept only when that session exists, as in `createRun`.
   */
  importRun(
    run: RunRecord,
    points: StoredPoint[],
    steps?: RunStep[],
    pauses?: RunPause[],
  ): Promise<boolean>
  /** Session steps as run (#101): the step that ended and the ones that started, in one write */
  saveStepChange(runId: string, ended: RunStep | null, started: RunStep[]): Promise<void>
  /** The steps of a run in order; empty for a free run */
  loadRunSteps(runId: string): Promise<RunStep[]>
  /** The steps of several runs in one read (#134), by run id; a run without steps is left out */
  loadStepsOfRuns(runIds: readonly string[]): Promise<Map<string, RunStep[]>>
  /** How many bonus rounds were asked for in a run (#285), the ones not started yet included */
  saveBonusRounds(runId: string, rounds: number): Promise<void>
  /** 0 when none were asked for */
  loadBonusRounds(runId: string): Promise<number>
  /** Stores a pause of a run (#154), or replaces the one at its position (to close it) */
  savePause(runId: string, pause: RunPause): Promise<void>
  /** The pauses of a run in order */
  loadPauses(runId: string): Promise<RunPause[]>
  /** Stored route overviews of finished runs (a cache; see `loadRouteOverviews`) */
  readOverviews(): Promise<RouteOverview[]>
  /** Stores or replaces the overview of a run */
  saveOverview(overview: RouteOverview): Promise<void>
  /** Stored running of finished runs (#266; a cache, see `loadRunEfforts`) */
  readEfforts(): Promise<RunEffort[]>
  /** Stores or replaces the running of a run */
  saveEffort(effort: RunEffort): Promise<void>
  /** Sessions that have a finished run, test runs aside: the done sessions of every program */
  doneSessionIds(): Promise<string[]>
  /**
   * Links a run to a session afterwards (#102), or unlinks it with null. Resolves with the link
   * as stored: null when the session no longer exists. Throws when the run does not exist.
   */
  setRunSession(runId: string, sessionId: string | null): Promise<string | null>
}

/** Runs each operation strictly after the previous one finished */
export type Queue = <T>(op: () => Promise<T>) => Promise<T>

/**
 * One queue for every repository on the same connection, so a training program write never
 * interleaves with the writes of a run in progress.
 */
export function createQueue(): Queue {
  let tail: Promise<unknown> = Promise.resolve()
  return <T>(op: () => Promise<T>): Promise<T> => {
    const next = tail.then(op)
    tail = next.catch(() => {})
    return next
  }
}

/** Run every call strictly after the previous one on this queue finished, so writes land in order. */
export function serialized(repo: RunRepository, enqueue: Queue = createQueue()): RunRepository {
  return {
    createRun: (run) => enqueue(() => repo.createRun(run)),
    updateRun: (run) => enqueue(() => repo.updateRun(run)),
    addPoint: (runId, segment, point) => enqueue(() => repo.addPoint(runId, segment, point)),
    renameRun: (id, name) => enqueue(() => repo.renameRun(id, name)),
    setTestRun: (id, test) => enqueue(() => repo.setTestRun(id, test)),
    setActivity: (id, activity) => enqueue(() => repo.setActivity(id, activity)),
    deleteRun: (id) => enqueue(() => repo.deleteRun(id)),
    findUnfinished: () => enqueue(() => repo.findUnfinished()),
    getRun: (id) => enqueue(() => repo.getRun(id)),
    listFinished: () => enqueue(() => repo.listFinished()),
    loadPoints: (runId) => enqueue(() => repo.loadPoints(runId)),
    importRun: (run, points, steps, pauses) =>
      enqueue(() => repo.importRun(run, points, steps, pauses)),
    saveStepChange: (runId, ended, started) =>
      enqueue(() => repo.saveStepChange(runId, ended, started)),
    loadRunSteps: (runId) => enqueue(() => repo.loadRunSteps(runId)),
    loadStepsOfRuns: (runIds) => enqueue(() => repo.loadStepsOfRuns(runIds)),
    saveBonusRounds: (runId, rounds) => enqueue(() => repo.saveBonusRounds(runId, rounds)),
    loadBonusRounds: (runId) => enqueue(() => repo.loadBonusRounds(runId)),
    savePause: (runId, pause) => enqueue(() => repo.savePause(runId, pause)),
    loadPauses: (runId) => enqueue(() => repo.loadPauses(runId)),
    readOverviews: () => enqueue(() => repo.readOverviews()),
    saveOverview: (overview) => enqueue(() => repo.saveOverview(overview)),
    readEfforts: () => enqueue(() => repo.readEfforts()),
    saveEffort: (effort) => enqueue(() => repo.saveEffort(effort)),
    doneSessionIds: () => enqueue(() => repo.doneSessionIds()),
    setRunSession: (runId, sessionId) => enqueue(() => repo.setRunSession(runId, sessionId)),
  }
}

/** Stand-in when the database could not be opened: every call fails, so the run shows "Not saving". */
export function unavailableRunRepository(cause: unknown): RunRepository {
  const fail = async (): Promise<never> => {
    throw new Error(`Database unavailable: ${String(cause)}`)
  }
  return {
    createRun: fail,
    updateRun: fail,
    addPoint: fail,
    renameRun: fail,
    setTestRun: fail,
    setActivity: fail,
    deleteRun: fail,
    findUnfinished: fail,
    getRun: fail,
    listFinished: fail,
    loadPoints: fail,
    importRun: fail,
    saveStepChange: fail,
    loadRunSteps: fail,
    loadStepsOfRuns: fail,
    saveBonusRounds: fail,
    loadBonusRounds: fail,
    savePause: fail,
    loadPauses: fail,
    readOverviews: fail,
    saveOverview: fail,
    readEfforts: fail,
    saveEffort: fail,
    doneSessionIds: fail,
    setRunSession: fail,
  }
}

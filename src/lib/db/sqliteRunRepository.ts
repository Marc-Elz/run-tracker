import type { TrackPoint } from '@/lib/geo'
import type { RouteOverview } from '@/lib/routeOverview'
import type { RunEffort } from '@/lib/runEffort'
import type { RunStep, RunStepKind } from '@/lib/stepProgress'
import type { PauseKind, RunPause } from '@/lib/runPauses'
import type { TargetKind } from '@/lib/training'
import type { SqlConnection } from './migrations'
import type { RunRecord, RunRepository, StoredPoint, StoredRunStatus } from './runRepository'

type Row = Record<string, unknown>

const optional = (value: unknown): number | undefined =>
  value === null || value === undefined ? undefined : Number(value)

export function toRunRecord(row: Row): RunRecord {
  return {
    id: String(row.id),
    name: row.name === null || row.name === undefined ? null : String(row.name),
    status: row.status as StoredRunStatus,
    startedAt: Number(row.started_at),
    finishedAt: optional(row.finished_at) ?? null,
    elapsedMs: Number(row.elapsed_ms),
    segment: Number(row.segment),
    segmentStartedAt: optional(row.segment_started_at) ?? null,
    movingMs: Number(row.moving_ms),
    distanceM: Number(row.distance_m),
    sessionId:
      row.session_id === null || row.session_id === undefined ? null : String(row.session_id),
    recordingLostAt: optional(row.recording_lost_at) ?? null,
    // Set only for an imported run, so a recorded run looks as it did before #228
    ...(row.source === 'gpx' ? { source: 'gpx' as const } : {}),
    ...(Number(row.is_test ?? 0) === 1 ? { test: true as const } : {}),
    ...(row.activity === 'ride' ? { activity: 'ride' as const } : {}),
  }
}

export function toStoredPoint(row: Row): StoredPoint {
  const point: StoredPoint = {
    segment: Number(row.segment),
    timestamp: Number(row.timestamp),
    lat: Number(row.lat),
    lon: Number(row.lon),
  }
  const accuracy = optional(row.accuracy)
  const altitude = optional(row.altitude)
  const speed = optional(row.speed)
  if (accuracy !== undefined) point.accuracy = accuracy
  if (altitude !== undefined) point.altitude = altitude
  if (speed !== undefined) point.speed = speed
  return point
}

export function toRunPause(row: Row): RunPause {
  return {
    position: Number(row.position),
    kind: String(row.kind) as PauseKind,
    startedAt: Number(row.started_at),
    endedAt: optional(row.ended_at) ?? null,
    startedElapsedMs: Number(row.started_elapsed_ms),
    lat: optional(row.lat) ?? null,
    lon: optional(row.lon) ?? null,
  }
}

export function toRouteOverview(row: Row): RouteOverview {
  return {
    runId: String(row.run_id),
    algo: Number(row.algo),
    lines: JSON.parse(String(row.lines)) as RouteOverview['lines'],
    bounds:
      row.bounds === null || row.bounds === undefined
        ? null
        : (JSON.parse(String(row.bounds)) as RouteOverview['bounds']),
  }
}

export function toRunEffort(row: Row): RunEffort {
  return {
    runId: String(row.run_id),
    algo: Number(row.algo),
    runningMs: Number(row.running_ms),
    runningM: Number(row.running_m),
    longestMs: Number(row.longest_ms),
  }
}

export function toRunStep(row: Row): RunStep {
  return {
    position: Number(row.position),
    kind: String(row.kind) as RunStepKind,
    targetKind: String(row.target_kind) as TargetKind,
    targetValue: optional(row.target_value) ?? null,
    paceMin: optional(row.pace_min) ?? null,
    paceMax: optional(row.pace_max) ?? null,
    repetition: optional(row.repetition) ?? null,
    repetitions: optional(row.repetitions) ?? null,
    startedElapsedMs: Number(row.started_elapsed_ms),
    startedDistanceM: Number(row.started_distance_m),
    endedElapsedMs: optional(row.ended_elapsed_ms) ?? null,
    endedDistanceM: optional(row.ended_distance_m) ?? null,
    // Set only on a step of a bonus round (#285)
    ...(optional(row.bonus) === undefined ? {} : { bonus: Number(row.bonus) }),
  }
}

const insertStep = (runId: string, s: RunStep) => ({
  statement: `INSERT INTO run_steps (run_id, position, kind, target_kind, target_value, pace_min,
    pace_max, repetition, repetitions, started_elapsed_ms, started_distance_m, ended_elapsed_ms,
    ended_distance_m, bonus) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  values: [
    runId,
    s.position,
    s.kind,
    s.targetKind,
    s.targetValue,
    s.paceMin,
    s.paceMax,
    s.repetition,
    s.repetitions,
    s.startedElapsedMs,
    s.startedDistanceM,
    s.endedElapsedMs,
    s.endedDistanceM,
    s.bonus ?? null,
  ],
})

/** Insert, or replace the pause at the same position (closing an open one) */
const upsertPause = (runId: string, p: RunPause) => ({
  statement: `INSERT OR REPLACE INTO run_pauses (run_id, position, kind, started_at, ended_at,
    started_elapsed_ms, lat, lon) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  values: [runId, p.position, p.kind, p.startedAt, p.endedAt, p.startedElapsedMs, p.lat, p.lon],
})

/**
 * The value written to `runs.session_id`: the session when it exists, else NULL. Takes the
 * session id as its one value. A dangling link would fail the whole insert, and a run must never
 * go unsaved over its link. A session may have several runs (#116).
 */
const SESSION_LINK = `(SELECT s.id FROM program_sessions s WHERE s.id = ?)`

/**
 * Runs on the app database (opened by `openDb`). Every `run` call commits on its own, so a killed
 * app loses at most the write in flight.
 */
export function createSqliteRunRepository(db: SqlConnection): RunRepository {
  return {
    async createRun(run) {
      const now = Date.now()
      await db.run(
        `INSERT INTO runs (id, status, started_at, finished_at, elapsed_ms, segment,
          segment_started_at, moving_ms, distance_m, created_at, updated_at, recording_lost_at,
          session_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${SESSION_LINK})`,
        [
          run.id,
          run.status,
          run.startedAt,
          run.finishedAt,
          run.elapsedMs,
          run.segment,
          run.segmentStartedAt,
          run.movingMs,
          run.distanceM,
          now,
          now,
          run.recordingLostAt,
          run.sessionId,
        ],
      )
      const stored = await db.query('SELECT session_id FROM runs WHERE id = ?', [run.id])
      const link = stored.values?.[0]?.session_id
      return link === null || link === undefined ? null : String(link)
    },
    async updateRun(run) {
      await db.run(
        `UPDATE runs SET status = ?, finished_at = ?, elapsed_ms = ?, segment = ?,
          segment_started_at = ?, moving_ms = ?, distance_m = ?, recording_lost_at = ?,
          updated_at = ?
         WHERE id = ?`,
        [
          run.status,
          run.finishedAt,
          run.elapsedMs,
          run.segment,
          run.segmentStartedAt,
          run.movingMs,
          run.distanceM,
          run.recordingLostAt,
          Date.now(),
          run.id,
        ],
      )
    },
    async addPoint(runId: string, segment: number, p: TrackPoint) {
      await db.run(
        `INSERT INTO track_points (run_id, segment, timestamp, lat, lon, accuracy, altitude, speed)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          runId,
          segment,
          p.timestamp,
          p.lat,
          p.lon,
          p.accuracy ?? null,
          p.altitude ?? null,
          p.speed ?? null,
        ],
      )
    },
    async renameRun(id, name) {
      await db.run('UPDATE runs SET name = ?, updated_at = ? WHERE id = ?', [name, Date.now(), id])
    },
    async setTestRun(id, test) {
      await db.run('UPDATE runs SET is_test = ?, updated_at = ? WHERE id = ?', [
        test ? 1 : 0,
        Date.now(),
        id,
      ])
      const stored = await db.query('SELECT id FROM runs WHERE id = ?', [id])
      if ((stored.values ?? []).length === 0) throw new Error(`Run ${id} not found`)
    },
    async setActivity(id, activity) {
      await db.run('UPDATE runs SET activity = ?, updated_at = ? WHERE id = ?', [
        activity === 'run' ? null : activity,
        Date.now(),
        id,
      ])
      const stored = await db.query('SELECT id FROM runs WHERE id = ?', [id])
      if ((stored.values ?? []).length === 0) throw new Error(`Run ${id} not found`)
    },
    async deleteRun(id) {
      // Points, steps and pauses go with it (ON DELETE CASCADE; the plugin turns foreign keys on)
      await db.run('DELETE FROM runs WHERE id = ?', [id])
    },
    async findUnfinished() {
      const result = await db.query(
        `SELECT * FROM runs WHERE status != 'finished' ORDER BY started_at DESC`,
      )
      return (result.values ?? []).map(toRunRecord)
    },
    async getRun(id) {
      const result = await db.query('SELECT * FROM runs WHERE id = ?', [id])
      const row = result.values?.[0]
      return row ? toRunRecord(row) : null
    },
    async listFinished() {
      const result = await db.query(
        `SELECT * FROM runs WHERE status = 'finished' ORDER BY started_at DESC`,
      )
      return (result.values ?? []).map(toRunRecord)
    },
    async loadPoints(runId) {
      const result = await db.query(
        `SELECT segment, timestamp, lat, lon, accuracy, altitude, speed FROM track_points
         WHERE run_id = ? ORDER BY segment, timestamp, id`,
        [runId],
      )
      return (result.values ?? []).map(toStoredPoint)
    },
    async importRun(run, points, steps = [], pauses = []) {
      const existing = await db.query('SELECT id FROM runs WHERE id = ?', [run.id])
      if ((existing.values ?? []).length > 0) return false
      const now = Date.now()
      // One transaction: either the whole run is stored or none of it
      await db.executeSet(
        [
          {
            statement: `INSERT INTO runs (id, name, status, started_at, finished_at, elapsed_ms,
              segment, segment_started_at, moving_ms, distance_m, created_at, updated_at,
              recording_lost_at, source, is_test, activity, session_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${SESSION_LINK})`,
            values: [
              run.id,
              run.name,
              run.status,
              run.startedAt,
              run.finishedAt,
              run.elapsedMs,
              run.segment,
              run.segmentStartedAt,
              run.movingMs,
              run.distanceM,
              now,
              now,
              run.recordingLostAt,
              run.source ?? null,
              run.test ? 1 : 0,
              run.activity ?? null,
              run.sessionId,
            ],
          },
          ...points.map((p) => ({
            statement: `INSERT INTO track_points (run_id, segment, timestamp, lat, lon, accuracy, altitude, speed)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            values: [
              run.id,
              p.segment,
              p.timestamp,
              p.lat,
              p.lon,
              p.accuracy ?? null,
              p.altitude ?? null,
              p.speed ?? null,
            ],
          })),
          ...steps.map((step) => insertStep(run.id, step)),
          ...pauses.map((pause) => upsertPause(run.id, pause)),
        ],
        true,
      )
      return true
    },
    async saveStepChange(runId, ended, started) {
      const set = started.map((step) => insertStep(runId, step))
      if (ended) {
        set.unshift({
          statement: `UPDATE run_steps SET ended_elapsed_ms = ?, ended_distance_m = ?
           WHERE run_id = ? AND position = ?`,
          values: [ended.endedElapsedMs, ended.endedDistanceM, runId, ended.position],
        })
      }
      // One transaction, so a step never ends without the next one starting
      if (set.length > 0) await db.executeSet(set, true)
    },
    async loadRunSteps(runId) {
      const result = await db.query('SELECT * FROM run_steps WHERE run_id = ? ORDER BY position', [
        runId,
      ])
      return (result.values ?? []).map(toRunStep)
    },
    async loadStepsOfRuns(runIds) {
      const found = new Map<string, RunStep[]>()
      // In chunks, well under SQLite's limit on bound values
      for (let i = 0; i < runIds.length; i += 500) {
        const ids = runIds.slice(i, i + 500)
        const result = await db.query(
          `SELECT * FROM run_steps WHERE run_id IN (${ids.map(() => '?').join(', ')})
           ORDER BY run_id, position`,
          [...ids],
        )
        for (const row of result.values ?? []) {
          const id = String(row.run_id)
          found.set(id, [...(found.get(id) ?? []), toRunStep(row)])
        }
      }
      return found
    },
    async saveBonusRounds(runId, rounds) {
      await db.run('UPDATE runs SET bonus_rounds = ? WHERE id = ?', [rounds, runId])
    },
    async loadBonusRounds(runId) {
      const result = await db.query('SELECT bonus_rounds FROM runs WHERE id = ?', [runId])
      return Number(result.values?.[0]?.bonus_rounds ?? 0)
    },
    async savePause(runId, pause) {
      const { statement, values } = upsertPause(runId, pause)
      await db.run(statement, values)
    },
    async loadPauses(runId) {
      const result = await db.query('SELECT * FROM run_pauses WHERE run_id = ? ORDER BY position', [
        runId,
      ])
      return (result.values ?? []).map(toRunPause)
    },
    async readOverviews() {
      const result = await db.query(
        `SELECT o.run_id, o.algo, o.lines, o.bounds FROM route_overview o
         JOIN runs r ON r.id = o.run_id WHERE r.status = 'finished'`,
      )
      return (result.values ?? []).map(toRouteOverview)
    },
    async doneSessionIds() {
      const result = await db.query(
        `SELECT DISTINCT session_id FROM runs
         WHERE status = 'finished' AND session_id IS NOT NULL AND is_test = 0`,
      )
      return (result.values ?? []).map((row) => String(row.session_id))
    },
    async setRunSession(runId, sessionId) {
      await db.run(`UPDATE runs SET session_id = ${SESSION_LINK}, updated_at = ? WHERE id = ?`, [
        sessionId,
        Date.now(),
        runId,
      ])
      const stored = await db.query('SELECT session_id FROM runs WHERE id = ?', [runId])
      const rows = stored.values ?? []
      if (rows.length === 0) throw new Error(`Run ${runId} not found`)
      const link = rows[0]?.session_id
      return link === null || link === undefined ? null : String(link)
    },
    async saveOverview(o) {
      await db.run(
        `INSERT OR REPLACE INTO route_overview (run_id, algo, lines, bounds) VALUES (?, ?, ?, ?)`,
        [o.runId, o.algo, JSON.stringify(o.lines), o.bounds ? JSON.stringify(o.bounds) : null],
      )
    },
    async readEfforts() {
      const result = await db.query(
        `SELECT e.* FROM run_effort e JOIN runs r ON r.id = e.run_id WHERE r.status = 'finished'`,
      )
      return (result.values ?? []).map(toRunEffort)
    },
    async saveEffort(e) {
      await db.run(
        `INSERT OR REPLACE INTO run_effort (run_id, algo, running_ms, running_m, longest_ms)
         VALUES (?, ?, ?, ?, ?)`,
        [e.runId, e.algo, e.runningMs, e.runningM, e.longestMs],
      )
    },
  }
}

import type { RouteOverview } from '@/lib/routeOverview'
import type { RunEffort } from '@/lib/runEffort'
import type { RunStep } from '@/lib/stepProgress'
import type { RunPause } from '@/lib/runPauses'
import type { RunRecord, RunRepository, StoredPoint } from './runRepository'

/**
 * Keeps runs in memory: used in the browser and in unit tests. It can't see the training
 * sessions (a separate repository), so a link to a deleted session stays.
 */
export function createMemoryRunRepository(): RunRepository {
  const runs = new Map<string, RunRecord>()
  const points = new Map<string, StoredPoint[]>()
  const overviews = new Map<string, RouteOverview>()
  const efforts = new Map<string, RunEffort>()
  const steps = new Map<string, RunStep[]>()
  const pauses = new Map<string, RunPause[]>()
  const bonusRounds = new Map<string, number>()

  return {
    async createRun(run) {
      if (runs.has(run.id)) throw new Error(`Run ${run.id} already exists`)
      runs.set(run.id, { ...run })
      points.set(run.id, [])
      return run.sessionId
    },
    async updateRun(run) {
      if (!runs.has(run.id)) throw new Error(`Run ${run.id} not found`)
      // The name is changed only by renameRun, the link only by createRun, the test mark only by
      // setTestRun and the activity only by setActivity, as in SQLite
      const { name, sessionId, test, activity } = runs.get(run.id)!
      const next: RunRecord = { ...run, name, sessionId }
      delete next.test
      delete next.activity
      runs.set(run.id, { ...next, ...(test ? { test } : {}), ...(activity ? { activity } : {}) })
    },
    async addPoint(runId, segment, point) {
      const list = points.get(runId)
      if (!list) throw new Error(`Run ${runId} not found`)
      list.push({ ...point, segment })
    },
    async renameRun(id, name) {
      const run = runs.get(id)
      if (!run) throw new Error(`Run ${id} not found`)
      run.name = name
    },
    async setTestRun(id, test) {
      const run = runs.get(id)
      if (!run) throw new Error(`Run ${id} not found`)
      if (test) run.test = true
      else delete run.test
    },
    async setActivity(id, activity) {
      const run = runs.get(id)
      if (!run) throw new Error(`Run ${id} not found`)
      if (activity === 'run') delete run.activity
      else run.activity = activity
    },
    async deleteRun(id) {
      runs.delete(id)
      points.delete(id)
      steps.delete(id)
      pauses.delete(id)
      bonusRounds.delete(id)
      overviews.delete(id)
      efforts.delete(id)
    },
    async findUnfinished() {
      return [...runs.values()]
        .filter((r) => r.status !== 'finished')
        .sort((a, b) => b.startedAt - a.startedAt)
        .map((r) => ({ ...r }))
    },
    async getRun(id) {
      const run = runs.get(id)
      return run ? { ...run } : null
    },
    async listFinished() {
      return [...runs.values()]
        .filter((r) => r.status === 'finished')
        .sort((a, b) => b.startedAt - a.startedAt)
        .map((r) => ({ ...r }))
    },
    async loadPoints(runId) {
      return (points.get(runId) ?? []).map((p) => ({ ...p }))
    },
    async importRun(run, imported, importedSteps = [], importedPauses = []) {
      if (runs.has(run.id)) return false
      runs.set(run.id, { ...run })
      points.set(
        run.id,
        imported.map((p) => ({ ...p })),
      )
      steps.set(
        run.id,
        importedSteps.map((s) => ({ ...s })),
      )
      pauses.set(
        run.id,
        importedPauses.map((p) => ({ ...p })),
      )
      return true
    },
    async saveStepChange(runId, ended, started) {
      if (!runs.has(runId)) throw new Error(`Run ${runId} not found`)
      const list = (steps.get(runId) ?? []).map((s) =>
        ended && s.position === ended.position ? { ...ended } : s,
      )
      for (const step of started) {
        if (list.some((s) => s.position === step.position)) {
          throw new Error(`Step ${step.position} of run ${runId} already exists`)
        }
        list.push({ ...step })
      }
      steps.set(runId, list)
    },
    async loadRunSteps(runId) {
      return (steps.get(runId) ?? []).map((s) => ({ ...s })).sort((a, b) => a.position - b.position)
    },
    async loadStepsOfRuns(runIds) {
      const found = new Map<string, RunStep[]>()
      for (const id of runIds) {
        const list = (steps.get(id) ?? []).map((s) => ({ ...s }))
        if (list.length > 0)
          found.set(
            id,
            list.sort((a, b) => a.position - b.position),
          )
      }
      return found
    },
    async saveBonusRounds(runId, rounds) {
      if (!runs.has(runId)) throw new Error(`Run ${runId} not found`)
      bonusRounds.set(runId, rounds)
    },
    async loadBonusRounds(runId) {
      return bonusRounds.get(runId) ?? 0
    },
    async savePause(runId, pause) {
      if (!runs.has(runId)) throw new Error(`Run ${runId} not found`)
      const list = (pauses.get(runId) ?? []).filter((p) => p.position !== pause.position)
      pauses.set(runId, [...list, { ...pause }])
    },
    async loadPauses(runId) {
      return (pauses.get(runId) ?? [])
        .map((p) => ({ ...p }))
        .sort((a, b) => a.position - b.position)
    },
    async readOverviews() {
      return [...overviews.values()].filter((o) => runs.get(o.runId)?.status === 'finished')
    },
    async doneSessionIds() {
      const ids = [...runs.values()]
        .filter((r) => r.status === 'finished' && r.sessionId !== null && !r.test)
        .map((r) => r.sessionId!)
      return [...new Set(ids)]
    },
    async setRunSession(runId, sessionId) {
      const run = runs.get(runId)
      if (!run) throw new Error(`Run ${runId} not found`)
      run.sessionId = sessionId
      return sessionId
    },
    async saveOverview(overview) {
      if (!runs.has(overview.runId)) throw new Error(`Run ${overview.runId} not found`)
      overviews.set(overview.runId, overview)
    },
    async readEfforts() {
      return [...efforts.values()].filter((e) => runs.get(e.runId)?.status === 'finished')
    },
    async saveEffort(effort) {
      if (!runs.has(effort.runId)) throw new Error(`Run ${effort.runId} not found`)
      efforts.set(effort.runId, effort)
    },
  }
}

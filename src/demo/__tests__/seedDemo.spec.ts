import { beforeEach, describe, expect, it } from 'vitest'
import text from '../demo-backup.json?raw'
import { seedDemoFrom, shiftToRecent } from '../seedDemo'
import { createMemoryRunRepository } from '@/lib/db/memoryRunRepository'
import { createMemoryTrainingRepository } from '@/lib/db/memoryTrainingRepository'
import { followedProgramId, setFollowedProgram } from '@/lib/settings'
import { runColors } from '@/lib/trainingColors'

const DAY = 86_400_000
const NOW = Date.UTC(2026, 10, 17, 12)

function repos() {
  const run = createMemoryRunRepository()
  const training = createMemoryTrainingRepository()
  return {
    run,
    training,
    target: {
      importRun: run.importRun,
      importProgram: training.importProgram,
      getRun: run.getRun,
      getProgram: training.getProgram,
    },
  }
}

describe('shiftToRecent', () => {
  const backup = () => ({
    exportedAt: Date.UTC(2026, 0, 1, 7),
    runs: [
      {
        run: { startedAt: Date.UTC(2025, 11, 31, 8), finishedAt: Date.UTC(2025, 11, 31, 9) },
        points: [{ timestamp: Date.UTC(2025, 11, 31, 8) }],
      },
      { run: { startedAt: Date.UTC(2025, 11, 28, 8), finishedAt: null }, points: [] },
    ],
    programs: [{ program: { startDate: '2025-12-18', createdAt: 0, updatedAt: 0 } }],
  })

  it('moves the newest run to about a day ago, by whole days', () => {
    const shifted = shiftToRecent(backup(), NOW)
    const newest = shifted.runs[0]!.run.startedAt
    expect(NOW - newest).toBeGreaterThanOrEqual(DAY / 2)
    expect(NOW - newest).toBeLessThanOrEqual(1.5 * DAY)
    // Same time of day, and the other times move by the same amount
    expect(new Date(newest).getUTCHours()).toBe(8)
    const delta = newest - Date.UTC(2025, 11, 31, 8)
    expect(delta % DAY).toBe(0)
    expect(shifted.runs[0]!.points[0]!.timestamp).toBe(newest)
    expect(shifted.runs[1]!.run.startedAt).toBe(Date.UTC(2025, 11, 28, 8) + delta)
    expect(shifted.runs[1]!.run.finishedAt).toBeNull()
    expect(shifted.programs[0]!.program.createdAt).toBe(delta)
  })

  it('moves the program start date by the same days', () => {
    const shifted = shiftToRecent(backup(), NOW)
    const days = (shifted.runs[0]!.run.startedAt - Date.UTC(2025, 11, 31, 8)) / DAY
    const expected = new Date(Date.UTC(2025, 11, 18) + days * DAY).toISOString().slice(0, 10)
    expect(shifted.programs[0]!.program.startDate).toBe(expected)
  })

  it('leaves a backup without runs as it is', () => {
    const empty = { exportedAt: 5, runs: [] }
    expect(shiftToRecent(empty, NOW)).toEqual({ exportedAt: 5, runs: [] })
  })
})

describe('seedDemoFrom with the committed demo file', () => {
  beforeEach(() => setFollowedProgram(null))

  it('adds every run and both programs, recent, and follows the 5K builder', async () => {
    const { run, training, target } = repos()
    const result = await seedDemoFrom(target, text, NOW)

    expect(result).toMatchObject({ added: 12, skipped: 0, programsAdded: 2, problems: [] })
    const runs = await run.listFinished()
    expect(runs).toHaveLength(12)
    expect(NOW - runs[0]!.startedAt).toBeLessThanOrEqual(1.5 * DAY)
    expect(runs.every((r) => r.startedAt < NOW)).toBe(true)
    expect((await run.loadPoints(runs[0]!.id)).length).toBeGreaterThan(100)

    const programs = await training.listPrograms()
    expect(programs.map((p) => p.name).sort()).toEqual(['10K base', '5K builder'])
    const builder = programs.find((p) => p.name === '5K builder')!
    expect(followedProgramId.value).toBe(builder.id)
    expect(await training.listSessions(builder.id)).toHaveLength(12)
  })

  // #225: the heatmap's Training mode shows a gradient per program, so the runs need sessions
  it('links runs to sessions of both programs, in different colour families', async () => {
    const { run, training, target } = repos()
    await seedDemoFrom(target, text, NOW)
    const runs = await run.listFinished()
    const programs = await training.listPrograms()
    const sessions = (await Promise.all(programs.map((p) => training.listSessions(p.id)))).flat()
    const colors = runColors(runs, sessions, programs)

    expect(new Set(programs.map((p) => p.colorFamily)).size).toBe(2)
    const perProgram = (id: string | null) =>
      runs.filter((r) => colors.get(r.id)!.programId === id).length
    expect(programs.map((p) => perProgram(p.id)).sort()).toEqual([5, 6])
    expect(perProgram(null)).toBe(1)
    // Each linked run has its own session, so its own step of the gradient
    const linked = runs.filter((r) => r.sessionId !== null)
    expect(new Set(linked.map((r) => colors.get(r.id)!.color)).size).toBe(linked.length)
  })
})

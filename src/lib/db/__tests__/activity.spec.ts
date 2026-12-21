import { describe, expect, it } from 'vitest'
import { createMemoryRunRepository } from '../memoryRunRepository'
import { createSqliteRunRepository } from '../sqliteRunRepository'
import { MIGRATIONS, migrate } from '../migrations'
import type { RunRecord, RunRepository } from '../runRepository'
import { nodeSqlite, openTestDb } from './nodeSqlite'

const run = (id: string, over: Partial<RunRecord> = {}): RunRecord => ({
  id,
  name: null,
  status: 'finished',
  startedAt: 1,
  finishedAt: 2,
  elapsedMs: 1,
  segment: 0,
  segmentStartedAt: null,
  movingMs: 1,
  distanceM: 10,
  sessionId: null,
  recordingLostAt: null,
  ...over,
})

const implementations: [string, () => Promise<RunRepository>][] = [
  ['memory', async () => createMemoryRunRepository()],
]
if (nodeSqlite) {
  implementations.push([
    'sqlite',
    async () => {
      const db = openTestDb()
      await migrate(db)
      return createSqliteRunRepository(db)
    },
  ])
}

describe.each(implementations)('%s activity (#258)', (_name, open) => {
  it('marks a run as a ride and back, and an update of the run leaves the mark', async () => {
    const repo = await open()
    await repo.importRun(run('a'), [])
    expect(await repo.getRun('a')).not.toHaveProperty('activity')

    await repo.setActivity('a', 'ride')
    await repo.updateRun(run('a', { distanceM: 20 }))
    expect((await repo.listFinished())[0]).toMatchObject({ distanceM: 20, activity: 'ride' })

    await repo.setActivity('a', 'run')
    expect(await repo.getRun('a')).not.toHaveProperty('activity')
  })

  it('imports a ride as a ride', async () => {
    const repo = await open()
    await repo.importRun(run('a', { activity: 'ride' }), [])
    expect((await repo.getRun('a'))?.activity).toBe('ride')
  })

  it('keeps the activity and the test run mark (#249) apart', async () => {
    const repo = await open()
    await repo.importRun(run('a', { activity: 'ride', test: true }), [])
    await repo.updateRun(run('a', { distanceM: 20 }))
    expect(await repo.getRun('a')).toMatchObject({ distanceM: 20, activity: 'ride', test: true })
    await repo.setTestRun('a', false)
    expect((await repo.getRun('a'))?.activity).toBe('ride')
    await repo.setTestRun('a', true)
    await repo.setActivity('a', 'run')
    expect((await repo.getRun('a'))?.test).toBe(true)
  })

  it('refuses a run that does not exist', async () => {
    const repo = await open()
    await expect(repo.setActivity('nope', 'ride')).rejects.toThrow('not found')
  })
})

describe.skipIf(!nodeSqlite)('activity column on real SQLite', () => {
  it('is added on a phone at version 13, keeping every run a run and its test mark', async () => {
    const db = openTestDb()
    for (const [i, sql] of MIGRATIONS.slice(0, 13).entries()) {
      await db.execute(`${sql}PRAGMA user_version = ${i + 1};\n`)
    }
    await db.run(
      `INSERT INTO runs (id, status, started_at, finished_at, elapsed_ms, segment, moving_ms,
        distance_m, created_at, updated_at, is_test)
       VALUES ('r', 'finished', 1, 2, 1, 0, 1, 10, 0, 0, 1)`,
    )
    expect(await migrate(db)).toBe(MIGRATIONS.length)
    const stored = await createSqliteRunRepository(db).getRun('r')
    expect(stored).toMatchObject({ id: 'r', distanceM: 10, test: true })
    expect(stored).not.toHaveProperty('activity')
  })
})

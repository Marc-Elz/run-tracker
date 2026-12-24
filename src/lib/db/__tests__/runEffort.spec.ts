import { describe, expect, it } from 'vitest'
import type { RunEffort } from '@/lib/runEffort'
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
const effort = (runId: string, over: Partial<RunEffort> = {}): RunEffort => ({
  runId,
  algo: 1,
  runningMs: 600_000,
  runningM: 1620.5,
  longestMs: 240_000,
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

describe.each(implementations)('%s running of a run (#266)', (_name, open) => {
  it('stores it, replaces it, and drops it with the run', async () => {
    const repo = await open()
    await repo.importRun(run('a'), [])
    await repo.saveEffort(effort('a'))
    await repo.saveEffort(effort('a', { algo: 2, longestMs: 300_000 }))
    expect(await repo.readEfforts()).toEqual([effort('a', { algo: 2, longestMs: 300_000 })])
    await repo.deleteRun('a')
    expect(await repo.readEfforts()).toEqual([])
  })

  it('leaves out a run that is not finished, and refuses one that does not exist', async () => {
    const repo = await open()
    await repo.createRun(run('live', { status: 'running', finishedAt: null }))
    await repo.saveEffort(effort('live'))
    expect(await repo.readEfforts()).toEqual([])
    await expect(repo.saveEffort(effort('nope'))).rejects.toThrow(/not found|FOREIGN KEY/)
  })
})

describe.skipIf(!nodeSqlite)('run_effort on real SQLite', () => {
  it('is added on a phone at version 14, empty, with every run kept', async () => {
    const db = openTestDb()
    for (const [i, sql] of MIGRATIONS.slice(0, 14).entries()) {
      await db.execute(`${sql}PRAGMA user_version = ${i + 1};\n`)
    }
    await createSqliteRunRepository(db).importRun(run('r'), [])
    expect(await migrate(db)).toBe(MIGRATIONS.length)
    const repo = createSqliteRunRepository(db)
    expect((await repo.listFinished()).map((r) => r.id)).toEqual(['r'])
    expect(await repo.readEfforts()).toEqual([])
  })
})

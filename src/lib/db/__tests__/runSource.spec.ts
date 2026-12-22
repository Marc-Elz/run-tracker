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

describe.each(implementations)('%s run source (#228)', (_name, open) => {
  it('keeps an imported run marked and leaves a recorded run without a source', async () => {
    const repo = await open()
    await repo.importRun(run('a', { source: 'gpx' }), [])
    await repo.importRun(run('b'), [])
    expect((await repo.getRun('a'))?.source).toBe('gpx')
    expect(await repo.getRun('b')).not.toHaveProperty('source')
  })

  it('records a new run without a source', async () => {
    const repo = await open()
    await repo.createRun(run('c', { status: 'running', finishedAt: null, segmentStartedAt: 1 }))
    expect(await repo.getRun('c')).not.toHaveProperty('source')
  })
})

describe.skipIf(!nodeSqlite)('run source column on real SQLite', () => {
  it('adds the column on a phone at version 11, keeping every run recorded', async () => {
    const db = openTestDb()
    for (const [i, sql] of MIGRATIONS.slice(0, 11).entries()) {
      await db.execute(`${sql}PRAGMA user_version = ${i + 1};\n`)
    }
    // Raw SQL: today's repository writes the column this schema doesn't have yet
    await db.run(
      `INSERT INTO runs (id, status, started_at, finished_at, elapsed_ms, segment, moving_ms,
        distance_m, created_at, updated_at) VALUES ('r', 'finished', 1, 2, 1, 0, 1, 10, 0, 0)`,
    )
    await db.run(
      `INSERT INTO track_points (run_id, segment, timestamp, lat, lon) VALUES ('r', 0, 1, 52, 4)`,
    )

    expect(await migrate(db)).toBe(MIGRATIONS.length)
    const runs = createSqliteRunRepository(db)
    const stored = await runs.getRun('r')
    expect(stored).toMatchObject({ id: 'r', distanceM: 10 })
    expect(stored).not.toHaveProperty('source')
    expect(await runs.loadPoints('r')).toHaveLength(1)
  })
})

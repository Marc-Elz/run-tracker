import { describe, expect, it } from 'vitest'
import { createMemoryRunRepository } from '../memoryRunRepository'
import { createSqliteRunRepository } from '../sqliteRunRepository'
import { MIGRATIONS, migrate, schemaVersion } from '../migrations'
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

const PROGRAM_SQL = `INSERT INTO training_programs (id, name, weeks, created_at, updated_at)
  VALUES ('p', 'Plan', 1, 0, 0);
INSERT INTO program_sessions (id, program_id, week, position, type, title)
  VALUES ('s', 'p', 1, 0, 'easy', 'Easy');
`

const implementations: [string, () => Promise<RunRepository>][] = [
  ['memory', async () => createMemoryRunRepository()],
]
if (nodeSqlite) {
  implementations.push([
    'sqlite',
    async () => {
      const db = openTestDb()
      await migrate(db)
      await db.execute(PROGRAM_SQL)
      return createSqliteRunRepository(db)
    },
  ])
}

describe.each(implementations)('%s test run mark (#249)', (_name, open) => {
  it('marks and unmarks a run, and a new run is a real one', async () => {
    const repo = await open()
    await repo.createRun(run('a'))
    expect(await repo.getRun('a')).not.toHaveProperty('test')
    await repo.setTestRun('a', true)
    expect((await repo.getRun('a'))?.test).toBe(true)
    expect((await repo.listFinished())[0]?.test).toBe(true)
    await repo.setTestRun('a', false)
    expect(await repo.getRun('a')).not.toHaveProperty('test')
  })

  it('fails for a run that does not exist', async () => {
    const repo = await open()
    await expect(repo.setTestRun('nope', true)).rejects.toThrow('not found')
  })

  it('keeps the mark when the run is written again', async () => {
    const repo = await open()
    await repo.createRun(run('a'))
    await repo.setTestRun('a', true)
    await repo.updateRun(run('a', { distanceM: 20 }))
    expect(await repo.getRun('a')).toMatchObject({ distanceM: 20, test: true })
  })

  it('keeps the mark of an imported run', async () => {
    const repo = await open()
    await repo.importRun(run('a', { test: true }), [])
    await repo.importRun(run('b'), [])
    expect((await repo.getRun('a'))?.test).toBe(true)
    expect(await repo.getRun('b')).not.toHaveProperty('test')
  })

  it('does not count a test run for its session, until it is unmarked', async () => {
    const repo = await open()
    await repo.createRun(run('a', { sessionId: 's' }))
    await repo.setTestRun('a', true)
    expect(await repo.doneSessionIds()).toEqual([])
    expect((await repo.getRun('a'))?.sessionId).toBe('s')
    await repo.setTestRun('a', false)
    expect(await repo.doneSessionIds()).toEqual(['s'])
  })
})

describe.skipIf(!nodeSqlite)('test run column on real SQLite', () => {
  it('adds the column on a phone at version 12, keeping runs, points and session links', async () => {
    const db = openTestDb()
    for (const [i, sql] of MIGRATIONS.slice(0, 12).entries()) {
      await db.execute(`${sql}PRAGMA user_version = ${i + 1};\n`)
    }
    await db.execute(PROGRAM_SQL)
    // Raw SQL: today's repository writes the column this schema doesn't have yet
    await db.run(
      `INSERT INTO runs (id, status, started_at, finished_at, elapsed_ms, segment, moving_ms,
        distance_m, created_at, updated_at, session_id)
       VALUES ('r', 'finished', 1, 2, 1, 0, 1, 10, 0, 0, 's')`,
    )
    await db.run(
      `INSERT INTO track_points (run_id, segment, timestamp, lat, lon) VALUES ('r', 0, 1, 52, 4)`,
    )

    await migrate(db)
    expect(await schemaVersion(db)).toBeGreaterThanOrEqual(13)
    const runs = createSqliteRunRepository(db)
    const stored = await runs.getRun('r')
    expect(stored).toMatchObject({ id: 'r', distanceM: 10, sessionId: 's' })
    expect(stored).not.toHaveProperty('test')
    expect(await runs.loadPoints('r')).toHaveLength(1)
    expect(await runs.doneSessionIds()).toEqual(['s'])
  })
})

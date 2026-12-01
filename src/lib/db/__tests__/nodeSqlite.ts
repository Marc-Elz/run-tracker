import type { SqlConnection } from '../migrations'

import type { TrainingRepository } from '../trainingRepository'
import type { TrainingProgram } from '@/lib/training'

type NodeSqlite = typeof import('node:sqlite')

// Built into Node 22.5+; the repo also allows Node 20, where the real-SQLite tests are skipped
export const nodeSqlite: NodeSqlite | null = await import('node:sqlite').catch(() => null)

/**
 * A real in-memory SQLite database behind the plugin's connection interface, so migrations and
 * repository SQL run for real in unit tests. It copies what the plugin does on Android: `execute`
 * splits on ";\n" and runs the pieces in one transaction, `executeSet` runs a set in one
 * transaction, and foreign keys are on.
 */
export function openTestDb(): SqlConnection {
  if (!nodeSqlite) throw new Error('node:sqlite is not available')
  const db = new nodeSqlite.DatabaseSync(':memory:')
  db.exec('PRAGMA foreign_keys = ON')
  type Value = null | number | string
  const transaction = (work: () => void) => {
    db.exec('BEGIN')
    try {
      work()
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
  }
  return {
    async execute(statements) {
      transaction(() => {
        for (const statement of statements.split(';\n').filter((s) => s.trim())) db.exec(statement)
      })
    },
    async query(statement, values = []) {
      const rows = db.prepare(statement).all(...(values as Value[]))
      return { values: rows.map((row) => ({ ...row })) }
    },
    async run(statement, values = []) {
      db.prepare(statement).run(...(values as Value[]))
    },
    async executeSet(set) {
      transaction(() => {
        for (const { statement, values } of set) db.prepare(statement).run(...(values as Value[]))
      })
    },
  }
}

/**
 * Every program with its sessions and steps, read with the calls that work on any schema version.
 * `exportPrograms` also reads tables of later migrations, so it can't run on a database that is
 * about to be migrated.
 */
export async function programSnapshot(repo: TrainingRepository) {
  const out = []
  for (const { sessionCount: _count, ...program } of await repo.listPrograms()) {
    const sessions = await repo.listSessions(program.id)
    const steps = []
    for (const s of sessions) steps.push(...(await repo.loadSteps(s.id)))
    out.push({ program, sessions, steps })
  }
  return out
}

/**
 * A program as a database from before migration 11 holds it: today's repository also writes
 * `color_family` (#209), which such a schema does not have yet
 */
export async function insertLegacyProgram(db: SqlConnection, p: TrainingProgram) {
  await db.run(
    `INSERT INTO training_programs (id, name, goal, weeks, start_date, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [p.id, p.name, p.goal, p.weeks, p.startDate, p.createdAt, p.updatedAt],
  )
}

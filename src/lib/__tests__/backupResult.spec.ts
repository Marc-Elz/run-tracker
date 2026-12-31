import { describe, expect, it } from 'vitest'
import {
  inFixOrder,
  problemAdvice,
  resultLines,
  type BackupProblem,
  type ProblemCause,
} from '../backupResult'

const problem = (kind: BackupProblem['kind'], cause: ProblemCause): BackupProblem => ({
  kind,
  cause,
  label: 'x',
  reason: 'y',
})

describe('resultLines (#281)', () => {
  it('says what every number counts after a restore, runs and programs apart', () => {
    const result = {
      action: 'restore' as const,
      added: 5,
      skipped: 32,
      programsAdded: 0,
      programsSkipped: 2,
      problems: [
        problem('program', 'details'),
        problem('session', 'session-id'),
        problem('session', 'session'),
        problem('run', 'link'),
      ],
    }
    expect(resultLines(result)).toEqual([
      'Restored: 5 runs',
      'Already on this phone: 32 runs, 2 programs',
      'Left out: 1 program, 2 sessions',
      'Restored without their session: 1 run',
    ])
    expect(resultLines({ ...result, added: 0, problems: [] })[0]).toBe('Restored: nothing')
  })

  it('does not call an item left out when this phone has it', () => {
    const there = { ...problem('program', 'details'), onPhone: true }
    const session = { ...problem('session', 'session-id'), onPhone: true }
    const result = {
      action: 'restore' as const,
      added: 0,
      skipped: 36,
      programsAdded: 0,
      programsSkipped: 3,
      problems: [there, session],
    }
    expect(resultLines(result)).toEqual([
      'Restored: nothing',
      'Already on this phone: 36 runs, 3 programs',
    ])
    expect(problemAdvice(session, 'restore')).toContain('make a new backup')
    expect(problemAdvice(there, 'restore')).toMatch(/^Nothing is missing: this program is already/)
  })

  it('says a damaged item is in the backup but cannot be restored from it', () => {
    const result = { action: 'backup' as const, runs: 37, programs: 2, savedAs: 'b.json' }
    expect(resultLines({ ...result, problems: [] })).toEqual([
      'Saved 37 runs, 2 programs to Download/b.json',
    ])
    const problems = [
      problem('run', 'details'),
      problem('program', 'details'),
      problem('session', 'session'),
    ]
    expect(resultLines({ ...result, savedAs: null, problems })).toEqual([
      'Backed up 37 runs, 2 programs',
      "In the file, but can't be restored from it: 1 run, 1 program, 1 session",
    ])
  })
})

it('lists a left-out session before the runs that lost their link to it (#281)', () => {
  const problems = [problem('run', 'link'), problem('session', 'session-id')]
  expect(inFixOrder(problems).map((p) => p.kind)).toEqual(['session', 'run'])
})

describe('problemAdvice (#281)', () => {
  it('fits the cause while the data is still on the phone', () => {
    expect(problemAdvice(problem('session', 'session-id'), 'backup')).toContain('Duplicate program')
    expect(problemAdvice(problem('session', 'session'), 'backup')).toContain('that session')
    expect(problemAdvice(problem('program', 'details'), 'backup')).toContain('Edit')
    expect(problemAdvice(problem('run', 'details'), 'backup')).toContain('Export GPX')
  })

  it('points to another source after a restore', () => {
    expect(problemAdvice(problem('run', 'details'), 'restore')).toContain('another backup')
    expect(problemAdvice(problem('session', 'session'), 'restore')).toContain('add this session')
    expect(problemAdvice(problem('program', 'details'), 'restore')).toContain('Link runs')
    expect(problemAdvice(problem('run', 'link'), 'restore')).toContain('link it to its session')
  })
})

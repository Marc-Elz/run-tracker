import { describe, expect, it } from 'vitest'
import type { RunRecord, StoredPoint } from '@/lib/db/runRepository'
import type { RunStep } from '@/lib/stepProgress'
import type { RunPause } from '@/lib/runPauses'
import { copyProgram, type ProgramBundle } from '@/lib/training'
import { BackupError, backupFileName, backupKey, buildBackup, parseBackup } from '../backup'

const run = (id: string, over: Partial<RunRecord> = {}): RunRecord => ({
  id,
  name: null,
  status: 'finished',
  startedAt: 1_000,
  finishedAt: 61_000,
  elapsedMs: 60_000,
  segment: 1,
  segmentStartedAt: null,
  movingMs: 55_000,
  distanceM: 150.5,
  sessionId: null,
  recordingLostAt: null,
  ...over,
})
const point = (over: Partial<StoredPoint> = {}): StoredPoint => ({
  segment: 0,
  timestamp: 2_000,
  lat: 52.1,
  lon: 4.3,
  ...over,
})

const runStep = (position: number, over: Partial<RunStep> = {}): RunStep => ({
  position,
  kind: 'walk',
  targetKind: 'duration',
  targetValue: 90,
  paceMin: null,
  paceMax: null,
  repetition: 1,
  repetitions: 6,
  startedElapsedMs: position * 90_000,
  startedDistanceM: position * 120.5,
  endedElapsedMs: (position + 1) * 90_000,
  endedDistanceM: (position + 1) * 120.5,
  ...over,
})

const runPause = (position: number, over: Partial<RunPause> = {}): RunPause => ({
  position,
  kind: 'auto',
  startedAt: 1_000_000 + position * 60_000,
  endedAt: 1_000_000 + position * 60_000 + 25_000,
  startedElapsedMs: position * 50_000,
  lat: 52.1,
  lon: 4.2,
  ...over,
})

describe('backupFileName', () => {
  it('uses the local date and time, so two backups on one day get their own names (#220)', () => {
    expect(backupFileName(new Date(2026, 9, 28, 23, 59).getTime())).toBe(
      'run-tracker-backup-2026-10-28-2359.json',
    )
    expect(backupFileName(new Date(2026, 0, 5, 7, 3).getTime())).toBe(
      'run-tracker-backup-2026-01-05-0703.json',
    )
  })
})

describe('buildBackup and parseBackup', () => {
  it('round-trips runs with names, segments and optional fields', () => {
    const runs = [
      {
        run: run('a', { name: 'Haren ✓' }),
        points: [point({ accuracy: 4, altitude: 1.5, speed: 2 }), point({ segment: 1, lat: 52.2 })],
        steps: [
          runStep(0),
          runStep(1, { kind: 'cooldown', targetKind: 'none', targetValue: null }),
        ],
        pauses: [runPause(0), runPause(1, { lat: null, lon: null })],
      },
      { run: run('b'), points: [], steps: [], pauses: [] },
    ]
    const text = buildBackup(runs, [], 5_000)
    expect(JSON.parse(text)).toMatchObject({
      format: 'run-tracker-backup',
      version: 2,
      exportedAt: 5_000,
    })
    expect(parseBackup(text)).toEqual({ runs, programs: [], problems: [] })
  })

  it('keeps the session a run was started from, and reads a run without one as a free run (#40)', () => {
    const linked = { run: run('a', { sessionId: 's1' }), points: [], steps: [], pauses: [] }
    expect(parseBackup(buildBackup([linked], [], 0)).runs).toEqual([linked])

    // Files made before #40 have no sessionId at all
    const { sessionId: _, ...old } = run('b')
    const text = JSON.stringify({
      format: 'run-tracker-backup',
      version: 1,
      exportedAt: 0,
      runs: [{ run: old, points: [] }],
    })
    expect(parseBackup(text).runs.map((r) => r.run)).toEqual([run('b')])
  })

  it.each(['', 7, {}])('keeps a run whose session link is %j, without the link (#277)', (bad) => {
    const entry = { run: run('a'), points: [point()], steps: [runStep(0)], pauses: [runPause(0)] }
    const text = JSON.stringify({
      format: 'run-tracker-backup',
      version: 2,
      exportedAt: 0,
      runs: [{ ...entry, run: { ...entry.run, sessionId: bad } }],
      programs: [],
    })
    const parsed = parseBackup(text)
    expect(parsed).toMatchObject({ runs: [entry], programs: [] })
    expect(parsed.problems).toEqual([
      expect.objectContaining({ kind: 'run', cause: 'link', id: 'a' }),
    ])
  })

  it('names each run it leaves out and says why, or gives its place in the file (#281)', () => {
    const startedAt = new Date(2020, 3, 15, 7, 12).getTime()
    const bad = run('x', { name: 'Haren', startedAt, distanceM: 5_020 })
    const text = JSON.stringify({
      format: 'run-tracker-backup',
      version: 2,
      exportedAt: 0,
      runs: [
        { run: bad, points: 'none' },
        { run: { ...bad, name: null }, points: [], steps: 7 },
        { run: { ...bad, name: 5 }, points: [], pauses: 7 },
        { run: { ...bad, name: '', startedAt: 'x', distanceM: null }, points: [] },
        'not an object',
      ],
      programs: [],
    })
    expect(parseBackup(text).problems.map((p) => [p.label, p.reason])).toEqual([
      ['Haren · Wed 15 Apr 2020 · 5.02 km', "Its GPS track can't be read."],
      ['Wed 15 Apr 2020 · 07:12 · 5.02 km', "Its training steps can't be read."],
      ['Wed 15 Apr 2020 · 07:12 · 5.02 km', 'Its name, date, time or distance is not valid.'],
      ['Run 4 in the file', 'Its name, date, time or distance is not valid.'],
      ['Run 5 in the file', 'Its name, date, time or distance is not valid.'],
    ])
  })

  it('keeps where recording stopped early, and reads a run without it as unmarked (#81)', () => {
    const marked = { run: run('a', { recordingLostAt: 1_500 }), points: [], steps: [], pauses: [] }
    expect(parseBackup(buildBackup([marked], [], 0)).runs).toEqual([marked])

    // Files made before #81 have no recordingLostAt at all; a non-number rejects the run
    const { recordingLostAt: _, ...old } = run('b')
    const text = JSON.stringify({
      format: 'run-tracker-backup',
      version: 2,
      exportedAt: 0,
      runs: [
        { run: old, points: [] },
        { run: { ...old, id: 'c', recordingLostAt: 'soon' }, points: [] },
      ],
      programs: [],
    })
    const parsed = parseBackup(text)
    expect(parsed.runs.map((r) => r.run)).toEqual([run('b')])
    expect(parsed.problems).toHaveLength(1)
  })

  it('keeps an imported run marked, and writes nothing for a recorded run (#228)', () => {
    const imported = { run: run('a', { source: 'gpx' }), points: [], steps: [], pauses: [] }
    const recorded = { run: run('b'), points: [], steps: [], pauses: [] }
    const text = buildBackup([imported, recorded], [], 0)
    expect(parseBackup(text).runs).toEqual([imported, recorded])
    expect(text.match(/"source"/g)).toHaveLength(1)

    // A missing or unknown source reads as a recorded run
    const unknown = JSON.stringify({
      format: 'run-tracker-backup',
      version: 2,
      exportedAt: 0,
      runs: [{ run: { ...run('c'), source: 'strava' }, points: [] }],
      programs: [],
    })
    expect(parseBackup(unknown).runs[0]!.run).not.toHaveProperty('source')
  })

  it('keeps the test run mark, and writes nothing for a real run (#249)', () => {
    const test = { run: run('a', { test: true }), points: [], steps: [], pauses: [] }
    const real = { run: run('b'), points: [], steps: [], pauses: [] }
    const text = buildBackup([test, real], [], 0)
    expect(parseBackup(text).runs).toEqual([test, real])
    expect(text.match(/"test"/g)).toHaveLength(1)

    // An older file has no mark, and anything but true reads as a real run
    const odd = JSON.stringify({
      format: 'run-tracker-backup',
      version: 2,
      exportedAt: 0,
      runs: [{ run: { ...run('c'), test: 'yes' }, points: [] }],
      programs: [],
    })
    expect(parseBackup(odd).runs[0]!.run).not.toHaveProperty('test')
  })

  it('changes the backup key when a run is marked as a test run (#249)', () => {
    expect(backupKey(0, [run('a')], [])).not.toBe(backupKey(0, [run('a', { test: true })], []))
  })

  it('keeps a bike ride marked, and writes nothing for a run (#258)', () => {
    const ride = { run: run('a', { activity: 'ride' }), points: [], steps: [], pauses: [] }
    const plain = { run: run('b'), points: [], steps: [], pauses: [] }
    const text = buildBackup([ride, plain], [], 0)
    expect(parseBackup(text).runs).toEqual([ride, plain])
    expect(text.match(/"activity"/g)).toHaveLength(1)
    // An unknown activity reads as a run
    const unknown = parseBackup(text.replace('"ride"', '"swim"'))
    expect(unknown.runs[0]!.run).not.toHaveProperty('activity')
    expect(backupKey(0, [ride.run], [])).not.toBe(backupKey(0, [run('a')], []))
  })

  it('changes the backup key when a run gets or loses its session', () => {
    expect(backupKey(0, [run('a')], [])).not.toBe(backupKey(0, [run('a', { sessionId: 's1' })], []))
  })

  it('keeps the backup key over a day, and changes it on the next day', () => {
    const morning = new Date(2026, 9, 28, 8).getTime()
    const evening = new Date(2026, 9, 28, 22).getTime()
    const nextDay = new Date(2026, 9, 29, 8).getTime()
    expect(backupKey(morning, [run('a')], [])).toBe(backupKey(evening, [run('a')], []))
    expect(backupKey(morning, [run('a')], [])).not.toBe(backupKey(nextDay, [run('a')], []))
  })

  it('keeps the order of the points', () => {
    const points = [
      point({ timestamp: 5 }),
      point({ timestamp: 5, lat: 1 }),
      point({ timestamp: 3 }),
    ]
    const parsed = parseBackup(buildBackup([{ run: run('a'), points }], [], 0))
    expect(parsed.runs[0]!.points).toEqual(points)
  })

  it('refuses text that is not JSON, not ours, or from a newer app, naming the reason', () => {
    expect(() => parseBackup('nope')).toThrow(BackupError)
    expect(() => parseBackup('[]')).toThrow(/not a Run Tracker backup/)
    expect(() => parseBackup('{"format":"other","version":1,"runs":[]}')).toThrow(
      /not a Run Tracker backup/,
    )
    expect(() => parseBackup('{"format":"run-tracker-backup","version":3,"runs":[]}')).toThrow(
      /newer version/,
    )
    expect(() => parseBackup('{"format":"run-tracker-backup","runs":[]}')).toThrow(/version/)
  })

  it('refuses a file holding a run that never finished', () => {
    for (const status of ['running', 'paused']) {
      const text = buildBackup(
        [
          { run: run('a'), points: [] },
          { run: run('b', { status } as Partial<RunRecord>), points: [] },
        ],
        [],
        0,
      )
      expect(() => parseBackup(text)).toThrow(/never finished/)
    }
  })

  it('leaves out a malformed run and counts it, keeping the others', () => {
    const good = { run: run('good'), points: [point()] }
    const raw = (over: object, points: unknown = []) => ({ run: { ...run('x'), ...over }, points })
    const text = JSON.stringify({
      format: 'run-tracker-backup',
      version: 1,
      exportedAt: 0,
      runs: [
        good,
        raw({ id: '' }),
        raw({ distanceM: null }),
        raw({ elapsedMs: -1 }),
        raw({ startedAt: Infinity }),
        raw({}, [{ lat: 91, lon: 0, timestamp: 1, segment: 0 }]),
        raw({}, [{ lat: 0, lon: 0, timestamp: 1, segment: 0, speed: 'fast' }]),
        raw({}, 'not a list'),
        'not an object',
        { points: [] },
      ],
    })
    const parsed = parseBackup(text)
    expect(parsed.runs.map((r) => r.run.id)).toEqual(['good'])
    expect(parsed.problems).toHaveLength(9)
  })

  it('reads a run without pauses as none, and rejects a run with a bad pause (#154)', () => {
    const entry = (pauses: unknown) => ({ run: run('x'), points: [], pauses })
    const text = JSON.stringify({
      format: 'run-tracker-backup',
      version: 2,
      exportedAt: 0,
      runs: [
        { run: run('old'), points: [] },
        entry([runPause(0)]),
        entry('not a list'),
        entry([runPause(0), runPause(0)]),
        entry([runPause(0, { kind: 'stop' as RunPause['kind'] })]),
        entry([runPause(0, { endedAt: null })]),
        entry([runPause(0, { endedAt: 999_999 })]),
        entry([runPause(0, { startedElapsedMs: -1 })]),
        entry([runPause(0, { lat: null })]),
        entry([{ position: 0 }]),
        // Out of range: the map would throw on it
        entry([runPause(0, { lat: 123 })]),
        entry([runPause(0, { lon: -181 })]),
        // Not stored or shown yet: kept, it would never be seen
        entry([runPause(0, { kind: 'manual' })]),
      ],
    })
    const parsed = parseBackup(text)
    expect(parsed.runs.map((r) => [r.run.id, r.pauses])).toEqual([
      ['old', []],
      ['x', [runPause(0)]],
    ])
    expect(parsed.problems).toHaveLength(11)
  })

  it('keeps the bonus round of a step, and rejects a bad one (#285)', () => {
    const entry = (steps: unknown) => ({ run: run('a'), points: [], steps })
    const read = (steps: unknown) =>
      parseBackup(JSON.stringify({ ...JSON.parse(buildBackup([], [], 1)), runs: [entry(steps)] }))
    const steps = [runStep(0), runStep(1, { bonus: 2 })]
    expect(read(steps).runs[0]!.steps).toEqual(steps)
    expect(read(steps).runs[0]!.steps![0]).not.toHaveProperty('bonus')
    for (const bonus of [0, -1, 1.5, 'x', null]) {
      expect(read([{ ...runStep(0), bonus }]).problems).toHaveLength(1)
    }
  })

  it('reads a run without steps as none, and rejects a run with a bad step list (#101)', () => {
    const entry = (steps: unknown) => ({ run: run('x'), points: [], steps })
    const text = JSON.stringify({
      format: 'run-tracker-backup',
      version: 2,
      exportedAt: 0,
      runs: [
        { run: run('old'), points: [] },
        entry([runStep(0)]),
        entry('not a list'),
        entry([runStep(0), runStep(0)]),
        entry([runStep(0, { kind: 'repeat' as RunStep['kind'] })]),
        entry([runStep(0, { targetKind: 'pace' as RunStep['targetKind'] })]),
        entry([runStep(0, { startedElapsedMs: -1 })]),
        entry([{ ...runStep(0), targetValue: '90' }]),
        entry([runStep(0, { repetition: 0 })]),
        entry([{ position: 0 }]),
      ],
    })
    const parsed = parseBackup(text)
    expect(parsed.runs.map((r) => [r.run.id, r.steps])).toEqual([
      ['old', []],
      ['x', [runStep(0)]],
    ])
    expect(parsed.problems).toHaveLength(8)
  })
})

describe('training programs in the backup', () => {
  const bundle = (id: string): ProgramBundle => ({
    program: {
      id,
      name: 'Half',
      goal: 'Sub 2:00',
      weeks: 10,
      startDate: '2027-01-04',
      colorFamily: 1,
      createdAt: 1,
      updatedAt: 2,
    },
    sessions: [
      {
        id: `${id}-s`,
        programId: id,
        week: 1,
        position: 0,
        type: 'intervals',
        title: '6×400 m',
        notes: null,
      },
    ],
    steps: [
      {
        id: `${id}-r`,
        sessionId: `${id}-s`,
        position: 0,
        kind: 'repeat',
        targetKind: 'none',
        targetValue: null,
        paceMin: null,
        paceMax: null,
        repetitions: 6,
        span: 1,
      },
      {
        id: `${id}-x`,
        sessionId: `${id}-s`,
        position: 1,
        kind: 'run',
        targetKind: 'distance',
        targetValue: 400,
        paceMin: 290,
        paceMax: 300,
        repetitions: null,
        span: null,
      },
    ],
  })
  const file = (programs: unknown, version = 2) =>
    JSON.stringify({ format: 'run-tracker-backup', version, exportedAt: 0, runs: [], programs })

  it('round-trips programs with their sessions and steps next to the runs', () => {
    const runs = [{ run: run('a'), points: [point()], steps: [], pauses: [] }]
    const programs = [bundle('p'), bundle('q')]
    expect(parseBackup(buildBackup(runs, programs, 0))).toEqual({ runs, programs, problems: [] })
  })

  it('keeps the skipped sessions of a program, and reads a program without them as none (#102)', () => {
    const skipped = { ...bundle('p'), skipped: ['p-s'] }
    const read = parseBackup(buildBackup([], [skipped, bundle('q')], 0))
    expect(read.programs[0]!.skipped).toEqual(['p-s'])
    expect(read.programs[1]).not.toHaveProperty('skipped')
    expect(read.problems).toEqual([])
  })

  it('drops skips of sessions the program does not have, without rejecting the program (#102)', () => {
    const odd = { ...bundle('p'), skipped: ['p-s', 'p-s', 'other', 7] }
    const read = parseBackup(file([odd]))
    expect(read.programs[0]!.skipped).toEqual(['p-s'])
    expect(read.problems).toEqual([])
    const none = parseBackup(file([{ ...bundle('p'), skipped: ['other'] }]))
    expect(none.programs[0]).not.toHaveProperty('skipped')
  })

  it('reads a missing or invalid colour family as null, without rejecting the program (#209)', () => {
    const { colorFamily: _family, ...older } = bundle('p').program
    const without = { ...bundle('p'), program: older }
    const odd = (id: string, colorFamily: unknown) => ({
      ...bundle(id),
      program: { ...bundle(id).program, colorFamily },
    })
    const read = parseBackup(
      file([without, odd('q', 4), odd('r', '2'), odd('s', 1.5), odd('t', 3)]),
    )
    expect(read.problems).toEqual([])
    expect(read.programs.map((b) => b.program.colorFamily)).toEqual([null, null, null, null, 3])
  })

  it('still reads a version 1 file, which has no programs', () => {
    const text = JSON.stringify({
      format: 'run-tracker-backup',
      version: 1,
      exportedAt: 0,
      runs: [],
    })
    expect(parseBackup(text)).toEqual({ runs: [], programs: [], problems: [] })
  })

  it('refuses a file whose programs are not a list', () => {
    expect(() => parseBackup(file({}))).toThrow(/training programs cannot be read/)
  })

  it('leaves out a malformed program, keeping the others', () => {
    const good = bundle('good')
    const broken = (change: (b: ProgramBundle) => unknown) => change(structuredClone(bundle('x')))
    const parsed = parseBackup(
      file([
        good,
        broken((b) => ({ ...b, program: { ...b.program, weeks: 0 } })),
        broken((b) => ({ ...b, program: { ...b.program, startDate: '2027-13-01' } })),
        broken((b) => ({ ...b, steps: 'none' })),
        // The rules of a program entered in the app
        broken((b) => ({ ...b, program: { ...b.program, weeks: 500 } })),
        broken((b) => ({ ...b, program: { ...b.program, name: 'x'.repeat(300) } })),
        'not an object',
      ]),
    )
    expect(parsed.programs.map((p) => p.program.id)).toEqual(['good'])
    expect(parsed.problems.map((p) => p.kind)).toEqual(Array(6).fill('program'))
  })

  it.each([{ week: 11 }, { programId: 'other' }, { type: 'sprint' }, { title: 'x'.repeat(300) }])(
    'refuses a session with %j',
    (over) => {
      const b = bundle('p')
      const parsed = parseBackup(file([{ ...b, sessions: [{ ...b.sessions[0], ...over }] }]))
      expect(parsed.programs[0]!.sessions).toEqual([])
      expect(parsed.problems).toMatchObject([{ kind: 'session', cause: 'session' }])
    },
  )

  it('names each program it leaves out and says why (#281)', () => {
    const b = bundle('x')
    const { sessions, steps } = b
    const parsed = parseBackup(
      file([
        { ...b, program: { ...b.program, weeks: 0 } },
        { ...b, program: { ...b.program, name: 7 } },
        { ...b, sessions: 'none' },
        b,
        { ...bundle('y'), sessions: [{ ...sessions[0], programId: 'y' }], steps },
      ]),
    )
    const details = 'Its name, goal, number of weeks or a date is not valid.'
    expect(parsed.problems.map((p) => [p.label, p.cause, p.reason])).toEqual([
      ['Half', 'details', details],
      ['Program 2 in the file', 'details', details],
      ['Half', 'details', "Its sessions or steps can't be read."],
      ['Half', 'ids', 'It uses the same ids as another program in the file.'],
    ])
    expect(parsed.programs).toEqual([b])
  })

  describe('a program with a bad session (#281)', () => {
    /** The good session of `bundle('p')`, and a second one to damage */
    const two = () => {
      const b = bundle('p')
      const other = bundle('q')
      const session = { ...other.sessions[0]!, programId: 'p', week: 2, title: 'Easy run' }
      return { good: b, session, steps: other.steps }
    }
    type Two = ReturnType<typeof two>
    const read = (change: (t: Two) => { session?: unknown; steps?: unknown[] }) => {
      const t = two()
      const { session = t.session, steps = t.steps } = change(t)
      return parseBackup(
        file([
          {
            ...t.good,
            sessions: [...t.good.sessions, session],
            steps: [...steps, ...t.good.steps],
            skipped: ['q-s'],
          },
        ]),
      )
    }
    const label = 'Easy run · week 2 · Half'

    it.each<[string, (t: Two) => { session?: unknown; steps?: unknown[] }, string, string]>([
      [
        'without an id',
        (t) => ({
          session: { ...t.session, id: '' },
          steps: t.steps.map((s) => ({ ...s, sessionId: '' })),
        }),
        label,
        'It has no id.',
      ],
      [
        'of an unknown type',
        (t) => ({ session: { ...t.session, type: 'sprint' } }),
        label,
        'Its title, week, type or notes are not valid.',
      ],
      [
        'without a readable title or week',
        (t) => ({ session: { ...t.session, title: 7, week: 'x' } }),
        'Session 2 in the file · Half',
        'Its title, week, type or notes are not valid.',
      ],
      [
        'with an unreadable step',
        (t) => ({ steps: [t.steps[0], { ...t.steps[1], kind: 'jump' }] }),
        label,
        "One of its steps can't be read.",
      ],
      [
        'whose repeat covers a step that is gone',
        (t) => ({ steps: [t.steps[0]] }),
        label,
        "Its steps don't fit together.",
      ],
      [
        'with a step id of another session',
        (t) => ({ steps: [t.steps[0], { ...t.steps[1], id: 'p-x' }] }),
        label,
        'It uses an id that is used elsewhere in the program.',
      ],
    ])('leaves out only the session %s, with its steps and skip', (_, change, name, reason) => {
      const parsed = read(change)
      expect(parsed.programs).toEqual([two().good])
      expect(parsed.problems).toEqual([
        expect.objectContaining({ kind: 'session', label: name, reason, id: 'p' }),
      ])
    })

    it('says so when steps belong to a session that is not in the file', () => {
      const parsed = read((t) => ({
        steps: [...t.steps, { ...t.steps[1], id: 'lost', sessionId: 'nowhere' }],
      }))
      expect(parsed.programs[0]!.sessions).toHaveLength(2)
      expect(parsed.programs[0]!.steps).toHaveLength(4)
      expect(parsed.problems).toMatchObject([{ kind: 'session', label: 'Unknown · Half' }])
    })

    it('leaves out both sessions that share an id, and keeps the program without sessions', () => {
      const b = bundle('p')
      const parsed = parseBackup(file([{ ...b, sessions: [...b.sessions, ...b.sessions] }]))
      expect(parsed.programs).toEqual([{ program: b.program, sessions: [], steps: [] }])
      expect(parsed.problems.map((p) => p.kind)).toEqual(['session', 'session'])
    })
  })

  it('reads a duplicate of a program whose session has no id, as the advice says (#281)', () => {
    const b = bundle('p')
    b.sessions[0]!.id = ''
    for (const step of b.steps) step.sessionId = ''
    expect(parseBackup(buildBackup([], [b], 0)).programs[0]!.sessions).toEqual([])
    const copy = copyProgram(b, 1)
    expect(parseBackup(buildBackup([], [copy], 0))).toEqual({
      runs: [],
      programs: [copy],
      problems: [],
    })
  })

  it('keeps a session without a title of its own, which is named from its steps (#143)', () => {
    const b = bundle('p')
    b.sessions[0]!.title = ''
    const parsed = parseBackup(buildBackup([], [b], 0))
    expect(parsed.problems).toEqual([])
    expect(parsed.programs[0]!.sessions[0]!.title).toBe('')
  })

  it('trims names and titles as the app does', () => {
    const b = bundle('p')
    b.program.name = '  Half  '
    b.sessions[0]!.title = ' 6×400 m '
    const parsed = parseBackup(file([b]))
    expect(parsed.programs[0]!.program.name).toBe('Half')
    expect(parsed.programs[0]!.sessions[0]!.title).toBe('6×400 m')
  })

  it('says a newer app made the file before looking at its programs', () => {
    expect(() => parseBackup(file({}, 3))).toThrow(/newer version/)
  })

  it('leaves out a program that reuses an id of another one in the same file', () => {
    const first = bundle('p')
    const sameProgram = bundle('p')
    const sameSession = { ...bundle('q'), sessions: [{ ...bundle('q').sessions[0]!, id: 'p-s' }] }
    const parsed = parseBackup(file([first, sameProgram, sameSession]))
    expect(parsed.programs).toEqual([first])
    expect(parsed.problems).toHaveLength(2)
  })
})

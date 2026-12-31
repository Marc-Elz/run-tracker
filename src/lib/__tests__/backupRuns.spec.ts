import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BackupError, buildBackup } from '../backup'
import { createMemoryRunRepository } from '../db/memoryRunRepository'
import { createMemoryTrainingRepository } from '../db/memoryTrainingRepository'
import type { RunRecord } from '../db/runRepository'
import type { TrainingProgram } from '../training'

// The share functions stand in: they read the pieces like the real ones and keep the joined text
const share = vi.hoisted(() => {
  const shared = { name: '', text: '', mime: '', pieces: 0, fileGone: false }
  const write = async (name: string, content: string | AsyncIterable<string>, mime: string) => {
    shared.name = name
    shared.mime = mime
    shared.text = ''
    shared.pieces = 0
    if (typeof content === 'string') shared.text = content
    else {
      for await (const piece of content) {
        shared.text += piece
        shared.pieces++
      }
    }
    return `file:///cache/${name}`
  }
  return {
    shared,
    reshareFile: vi.fn<(name: string, uri: string) => Promise<boolean>>(
      async () => !shared.fileGone,
    ),
    shareFile:
      vi.fn<
        (
          name: string,
          content: string | AsyncIterable<string>,
          mime: string,
        ) => Promise<string | null>
      >(write),
    // Writes to the cache without the share sheet (Save to Downloads)
    writeCacheFile: vi.fn<
      (name: string, content: string | AsyncIterable<string>) => Promise<string>
    >((name, content) => write(name, content, 'application/json')),
  }
})
vi.mock('../shareRun', () => ({
  shareFile: share.shareFile,
  reshareFile: share.reshareFile,
  cacheFileExists: async () => !share.shared.fileGone,
  writeCacheFile: share.writeCacheFile,
}))

// The native Downloads plugin stands in: it reports the name it saved under
const downloads = vi.hoisted(() => ({
  native: false,
  save: vi.fn<(cacheName: string, fileName: string, mime: string) => Promise<string>>(
    async (_cache, fileName) => fileName,
  ),
}))
vi.mock('../saveToDownloads', () => ({
  savesNatively: () => downloads.native,
  saveToDownloads: downloads.save,
}))

const { backUpRuns, restoreRuns } = await import('../backupRuns')

const finished = (id: string, startedAt: number): RunRecord => ({
  id,
  name: null,
  status: 'finished',
  startedAt,
  finishedAt: startedAt + 10,
  elapsedMs: 10,
  segment: 0,
  segmentStartedAt: null,
  movingMs: 10,
  distanceM: 5,
  sessionId: null,
  recordingLostAt: null,
})
const point = (timestamp: number) => ({ segment: 0, timestamp, lat: 1, lon: 2 })

/** Runs and programs as one source and target, like `stores/backup.ts` builds from its stores */
function repos() {
  const run = createMemoryRunRepository()
  const training = createMemoryTrainingRepository()
  return Object.assign(run, {
    training,
    listPrograms: () => training.listPrograms(),
    exportPrograms: () => training.exportPrograms(),
    importProgram: training.importProgram,
    getProgram: training.getProgram,
  })
}

describe('backup and restore of runs', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    share.shared.fileGone = false
    downloads.native = false
  })

  it('backs up finished runs only, oldest first, with their points', async () => {
    const repo = repos()
    await repo.importRun(finished('new', 20), [point(21)])
    await repo.importRun(finished('old', 10), [point(11), point(12)])
    await repo.createRun({ ...finished('live', 30), status: 'running', finishedAt: null })
    expect((await backUpRuns(repo, 0)).runs).toBe(2)
    const ids = (JSON.parse(share.shared.text).runs as { run: RunRecord; points: unknown[] }[]).map(
      (r) => [r.run.id, r.points.length],
    )
    expect(ids).toEqual([
      ['old', 2],
      ['new', 1],
    ])
  })

  it('hands the file over in pieces, one per run, and reports progress', async () => {
    const repo = repos()
    for (let i = 0; i < 3; i++) await repo.importRun(finished(`r${i}`, i), [point(i)])
    const seen: [number, number][] = []
    await backUpRuns(repo, 0, (done, total) => seen.push([done, total]))
    expect(share.shared.pieces).toBe(6) // header, 3 runs, start of programs, footer
    expect(seen).toEqual([
      [1, 3],
      [2, 3],
      [3, 3],
    ])
    expect(JSON.parse(share.shared.text).runs).toHaveLength(3)
  })

  it('shares the file with a dated name and reports the count, or 0 without runs', async () => {
    const repo = repos()
    expect((await backUpRuns(repo, 0)).runs).toBe(0)
    expect(share.shareFile).not.toHaveBeenCalled()
    await repo.importRun(finished('a', 1), [])
    expect((await backUpRuns(repo, new Date(2026, 9, 28).getTime())).runs).toBe(1)
    expect(share.shared.name).toBe('run-tracker-backup-2026-10-28-0000.json')
    expect(share.shared.mime).toBe('application/json')
  })

  describe('sharing the same backup again', () => {
    const day = new Date(2026, 9, 28, 12).getTime()
    const setup = async () => {
      const repo = repos()
      await repo.importRun(finished('a', 1), [point(1)])
      await repo.importRun(finished('b', 2), [point(2)])
      return repo
    }

    it('shares the file written before instead of building it again while nothing changed', async () => {
      const repo = await setup()
      const first = await backUpRuns(repo, day)
      expect(first.prepared).toMatchObject({ fileName: 'run-tracker-backup-2026-10-28-1200.json' })
      // Minutes later: still the same file, under its first name
      const second = await backUpRuns(repo, day + 5 * 60_000, undefined, first.prepared)
      expect(share.shareFile).toHaveBeenCalledOnce()
      expect(share.reshareFile).toHaveBeenCalledWith(
        'run-tracker-backup-2026-10-28-1200.json',
        first.prepared!.uri,
      )
      expect(second).toEqual({
        runs: 2,
        programs: 0,
        prepared: first.prepared,
        savedAs: null,
        problems: [],
      })
    })

    it('builds it again after a run was added, deleted or renamed, or on another day', async () => {
      const repo = await setup()
      let prepared = (await backUpRuns(repo, day)).prepared
      await repo.importRun(finished('c', 3), [])
      prepared = (await backUpRuns(repo, day, undefined, prepared)).prepared
      expect(share.shareFile).toHaveBeenCalledTimes(2)

      await repo.renameRun('a', 'Haren')
      prepared = (await backUpRuns(repo, day, undefined, prepared)).prepared
      expect(share.shareFile).toHaveBeenCalledTimes(3)

      await repo.deleteRun('c')
      prepared = (await backUpRuns(repo, day, undefined, prepared)).prepared
      expect(share.shareFile).toHaveBeenCalledTimes(4)

      await backUpRuns(repo, day + 86_400_000, undefined, prepared)
      expect(share.shareFile).toHaveBeenCalledTimes(5)
      expect(share.reshareFile).not.toHaveBeenCalled()
    })

    it('builds it again when the cached file is gone', async () => {
      const repo = await setup()
      const first = await backUpRuns(repo, day)
      share.shared.fileGone = true
      const second = await backUpRuns(repo, day, undefined, first.prepared)
      expect(share.reshareFile).toHaveBeenCalledOnce()
      expect(share.shareFile).toHaveBeenCalledTimes(2)
      expect(second.runs).toBe(2)
    })
  })

  describe('saving to Downloads (#220)', () => {
    const day = new Date(2026, 9, 28, 12).getTime()
    const setup = async () => {
      const repo = repos()
      await repo.importRun(finished('a', 1), [point(1)])
      return repo
    }

    it('writes the file to the cache and saves it to Downloads, without the share sheet', async () => {
      downloads.native = true
      const repo = await setup()
      const outcome = await backUpRuns(repo, day, undefined, null, 'downloads')
      expect(share.writeCacheFile).toHaveBeenCalledOnce()
      expect(share.shared.name).toBe('run-tracker-backup-2026-10-28-1200.json')
      expect(share.shareFile).not.toHaveBeenCalled()
      expect(share.reshareFile).not.toHaveBeenCalled()
      expect(downloads.save).toHaveBeenCalledWith(
        'run-tracker-backup-2026-10-28-1200.json',
        'run-tracker-backup-2026-10-28-1200.json',
        'application/json',
      )
      expect(outcome).toMatchObject({ runs: 1, savedAs: 'run-tracker-backup-2026-10-28-1200.json' })
      expect(JSON.parse(share.shared.text).runs).toHaveLength(1)
    })

    it('reports the name Android saved it under when the name was taken', async () => {
      downloads.native = true
      downloads.save.mockResolvedValueOnce('run-tracker-backup-2026-10-28-1200 (1).json')
      const outcome = await backUpRuns(await setup(), day, undefined, null, 'downloads')
      expect(outcome.savedAs).toBe('run-tracker-backup-2026-10-28-1200 (1).json')
    })

    it('uses the file written before, but saves it under the current time', async () => {
      downloads.native = true
      const repo = await setup()
      const first = await backUpRuns(repo, day, undefined, null, 'share')
      expect(share.shareFile).toHaveBeenCalledOnce()
      const later = day + 30 * 60_000
      const second = await backUpRuns(repo, later, undefined, first.prepared, 'downloads')
      expect(share.writeCacheFile).not.toHaveBeenCalled()
      expect(downloads.save).toHaveBeenCalledWith(
        'run-tracker-backup-2026-10-28-1200.json',
        'run-tracker-backup-2026-10-28-1230.json',
        'application/json',
      )
      expect(second.prepared).toBe(first.prepared)
    })

    it('writes the file again when the cached one is gone', async () => {
      downloads.native = true
      const repo = await setup()
      const first = await backUpRuns(repo, day, undefined, null, 'downloads')
      share.shared.fileGone = true
      await backUpRuns(repo, day, undefined, first.prepared, 'downloads')
      expect(share.writeCacheFile).toHaveBeenCalledTimes(2)
    })

    it('saves nothing when there is nothing to back up', async () => {
      downloads.native = true
      const outcome = await backUpRuns(repos(), day, undefined, null, 'downloads')
      expect(outcome).toEqual({
        runs: 0,
        programs: 0,
        prepared: null,
        savedAs: null,
        problems: [],
      })
      expect(downloads.save).not.toHaveBeenCalled()
    })

    it('downloads the file the normal way in the browser', async () => {
      const outcome = await backUpRuns(await setup(), day, undefined, null, 'downloads')
      expect(share.shareFile).toHaveBeenCalledOnce()
      expect(downloads.save).not.toHaveBeenCalled()
      expect(outcome.savedAs).toBeNull()
    })
  })

  it('restores into an empty repository exactly as it was, and a second restore adds nothing', async () => {
    const source = repos()
    const steps = [
      {
        position: 0,
        kind: 'run' as const,
        targetKind: 'duration' as const,
        targetValue: 60,
        paceMin: 300,
        paceMax: 330,
        repetition: 1,
        repetitions: 3,
        startedElapsedMs: 0,
        startedDistanceM: 0,
        endedElapsedMs: 60_000,
        endedDistanceM: 180,
      },
    ]
    // Auto-pauses (#154) come along too
    const pauses = [
      {
        position: 0,
        kind: 'auto' as const,
        startedAt: 30_000,
        endedAt: 55_000,
        startedElapsedMs: 29_000,
        lat: 52.1,
        lon: 4.2,
      },
    ]
    await source.importRun(
      { ...finished('a', 1), name: 'Haren' },
      [point(5), point(5), point(2)],
      steps,
      pauses,
    )
    await backUpRuns(source, 0)
    const text = share.shared.text

    const target = repos()
    const seen: [number, number][] = []
    expect(await restoreRuns(target, text, (done, total) => seen.push([done, total]))).toEqual({
      added: 1,
      skipped: 0,
      programsAdded: 0,
      programsSkipped: 0,
      problems: [],
    })
    expect(seen).toEqual([[1, 1]])
    expect(await target.getRun('a')).toEqual(await source.getRun('a'))
    expect(await target.loadPoints('a')).toEqual(await source.loadPoints('a'))
    expect(await target.loadRunSteps('a')).toEqual(steps)
    expect(await target.loadPauses('a')).toEqual(pauses)
    expect(await restoreRuns(target, text)).toMatchObject({ added: 0, skipped: 1, problems: [] })
    expect(await target.listFinished()).toHaveLength(1)
  })

  it('keeps the first of two runs with the same id in one file', async () => {
    const target = repos()
    const text = buildBackup(
      [
        { run: { ...finished('a', 1), name: 'first' }, points: [] },
        { run: { ...finished('a', 1), name: 'second' }, points: [] },
      ],
      [],
      0,
    )
    expect(await restoreRuns(target, text)).toMatchObject({ added: 1, skipped: 1, problems: [] })
    expect((await target.getRun('a'))?.name).toBe('first')
  })

  describe('what a restore could not read back (#281)', () => {
    const badPoint = { ...point(1), lat: 123 }

    it.each(['share', 'downloads'] as const)(
      'still writes a damaged run, names it, and names it again when the file is reused (%s)',
      async (to) => {
        downloads.native = to === 'downloads'
        const repo = repos()
        await repo.importRun(finished('ok', 1), [point(1)])
        await repo.importRun({ ...finished('bad', 2), name: 'Haren' }, [badPoint])
        const first = await backUpRuns(repo, 0, undefined, null, to)
        expect(JSON.parse(share.shared.text).runs).toHaveLength(2)
        expect(first.runs).toBe(2)
        expect(first.problems).toMatchObject([{ kind: 'run', cause: 'details' }])
        expect(first.problems[0]!.label).toContain('Haren')
        const again = await backUpRuns(repo, 0, undefined, first.prepared, to)
        expect(again.prepared).toBe(first.prepared)
        expect(again.problems).toEqual(first.problems)
      },
    )

    it('names a program with a bad session, still in the file', async () => {
      const repo = repos()
      await repo.importRun(finished('ok', 1), [])
      await repo.training.createProgram({
        id: 'p',
        name: 'Half',
        goal: null,
        weeks: 4,
        startDate: null,
        colorFamily: 2,
        createdAt: 1,
        updatedAt: 1,
      })
      await repo.training.saveSession({
        id: '',
        programId: 'p',
        week: 1,
        position: 0,
        type: 'easy',
        title: 'Easy',
        notes: null,
      })
      const { problems } = await backUpRuns(repo, 0)
      expect(JSON.parse(share.shared.text).programs).toHaveLength(1)
      expect(problems).toMatchObject([
        { kind: 'session', label: 'Easy · week 1 · Half', cause: 'session-id' },
      ])
    })

    it('says a left-out item is on this phone when it is, and counts it there', async () => {
      const target = repos()
      const program = {
        id: 'p',
        name: 'Walk to work',
        goal: null,
        weeks: 1,
        startDate: null,
        colorFamily: 2 as const,
        createdAt: 1,
        updatedAt: 1,
      }
      const session = {
        id: '',
        programId: 'p',
        week: 1,
        position: 0,
        type: 'easy' as const,
        title: 'Walk to work',
        notes: null,
      }
      const text = buildBackup(
        [{ run: finished('a', 1), points: [badPoint] }],
        [{ program, sessions: [session], steps: [] }],
        0,
      )
      // A phone without them: left out
      const empty = await restoreRuns(repos(), text)
      expect(empty).toMatchObject({ skipped: 0, programsAdded: 1, programsSkipped: 0 })
      expect(empty.problems.map((p) => p.onPhone)).toEqual([undefined, undefined])

      // The phone the backup came from, its session repaired since (#277)
      await target.importRun(finished('a', 1), [point(1)])
      await target.training.createProgram(program)
      await target.training.saveSession({ ...session, id: 's' })
      const result = await restoreRuns(target, text)
      expect(result).toMatchObject({ added: 0, skipped: 1, programsAdded: 0, programsSkipped: 1 })
      expect(result.problems).toMatchObject([
        { kind: 'run', onPhone: true },
        { kind: 'session', cause: 'session-id', onPhone: true },
      ])
      expect(await target.training.getSession('s')).not.toBeNull()
    })

    it('restores a program without its bad session, and the run of it without a link', async () => {
      const program = {
        id: 'p',
        name: 'Walk to work',
        goal: null,
        weeks: 1,
        startDate: null,
        colorFamily: 2 as const,
        createdAt: 1,
        updatedAt: 1,
      }
      const session = (id: string, position: number, title: string) => ({
        id,
        programId: 'p',
        week: 1,
        position,
        type: 'easy' as const,
        title,
        notes: null,
      })
      const sessions = [session('', 0, 'Walk there'), session('s', 1, 'Walk back')]
      const text = buildBackup(
        [
          { run: { ...finished('a', 1), sessionId: '' }, points: [point(1)] },
          { run: { ...finished('b', 2), sessionId: 's' }, points: [point(2)] },
        ],
        [{ program, sessions, steps: [] }],
        0,
      )
      const target = repos()
      const result = await restoreRuns(target, text)
      expect(result).toMatchObject({ added: 2, programsAdded: 1, programsSkipped: 0 })
      expect(result.problems).toMatchObject([
        { kind: 'run', cause: 'link' },
        { kind: 'session', label: 'Walk there · week 1 · Walk to work' },
      ])
      expect((await target.training.listSessions('p')).map((s) => s.id)).toEqual(['s'])
      expect((await target.getRun('a'))!.sessionId).toBeNull()
      expect((await target.getRun('b'))!.sessionId).toBe('s')

      // A program refused as a whole is named once, not again for its bad session
      const clashing = repos()
      await clashing.training.createProgram({ ...program, id: 'mine' })
      await clashing.training.saveSession({ ...session('s', 0, 'Mine'), programId: 'mine' })
      const clash = await restoreRuns(clashing, text)
      expect(clash.problems.map((p) => p.kind)).toEqual(['run', 'program'])
    })

    it('names a restored run that lost its link, but not one that was already here', async () => {
      const text = buildBackup([{ run: { ...finished('a', 1), sessionId: '' }, points: [] }], [], 0)
      const target = repos()
      const first = await restoreRuns(target, text)
      expect(first).toMatchObject({ added: 1, problems: [{ kind: 'run', cause: 'link' }] })
      expect(await restoreRuns(target, text)).toMatchObject({ skipped: 1, problems: [] })
    })
  })

  it('writes nothing when the file is unusable', async () => {
    const target = repos()
    await expect(restoreRuns(target, 'nope')).rejects.toThrow(BackupError)
    expect(await target.listFinished()).toEqual([])
  })

  describe('training programs', () => {
    const program = (id: string): TrainingProgram => ({
      id,
      name: 'Half',
      goal: null,
      weeks: 4,
      startDate: null,
      colorFamily: 2,
      createdAt: 1,
      updatedAt: 1,
    })
    const session = (id: string, programId: string) => ({
      id,
      programId,
      week: 1,
      position: 0,
      type: 'easy' as const,
      title: 'Easy',
      notes: null,
    })

    it('backs up programs when there are no runs at all', async () => {
      const store = repos()
      await store.training.createProgram(program('p'))
      expect(await backUpRuns(store, 0)).toMatchObject({ runs: 0, programs: 1 })
      expect(JSON.parse(share.shared.text).programs[0].program.id).toBe('p')
    })

    it('builds it again after a session or a step was edited', async () => {
      const day = new Date(2026, 9, 28, 12).getTime()
      const store = repos()
      await store.training.createProgram(program('p'))
      await store.training.saveSession(session('s', 'p'))
      let prepared = (await backUpRuns(store, day)).prepared
      await backUpRuns(store, day, undefined, prepared)
      expect(share.shareFile).toHaveBeenCalledTimes(1)

      await store.training.saveSession({ ...session('s', 'p'), notes: 'Hilly' })
      prepared = (await backUpRuns(store, day, undefined, prepared)).prepared
      expect(share.shareFile).toHaveBeenCalledTimes(2)

      await store.training.replaceSteps('s', [
        {
          id: 'x',
          sessionId: 's',
          position: 0,
          kind: 'cooldown',
          targetKind: 'none',
          targetValue: null,
          paceMin: null,
          paceMax: null,
          repetitions: null,
          span: null,
        },
      ])
      await backUpRuns(store, day, undefined, prepared)
      expect(share.shareFile).toHaveBeenCalledTimes(3)
    })

    it('restores programs next to runs, and skips the ones already on this phone', async () => {
      const source = repos()
      await source.importRun(finished('a', 1), [])
      await source.training.createProgram(program('p'))
      await source.training.saveSession(session('s', 'p'))
      await backUpRuns(source, 0)
      const text = share.shared.text

      const target = repos()
      expect(await restoreRuns(target, text)).toEqual({
        added: 1,
        skipped: 0,
        programsAdded: 1,
        programsSkipped: 0,
        problems: [],
      })
      expect(await target.training.exportPrograms()).toEqual(await source.training.exportPrograms())
      expect(await restoreRuns(target, text)).toMatchObject({
        programsAdded: 0,
        programsSkipped: 1,
      })
    })

    it('restores programs before runs, so a run finds its session, and keeps the link (#40)', async () => {
      const source = repos()
      await source.training.createProgram(program('p'))
      await source.training.saveSession(session('s', 'p'))
      await source.importRun({ ...finished('a', 1), sessionId: 's' }, [])
      await backUpRuns(source, 0)

      const target = repos()
      const order: string[] = []
      const importRun = target.importRun
      const importProgram = target.importProgram
      target.importRun = (run, points) => (order.push('run'), importRun(run, points))
      target.importProgram = (bundle) => (order.push('program'), importProgram(bundle))
      await restoreRuns(target, share.shared.text)
      expect(order).toEqual(['program', 'run'])
      expect(await target.doneSessionIds()).toEqual(['s'])
    })

    it('names a program whose ids clash with another one here, and restores the rest', async () => {
      const target = repos()
      await target.training.createProgram(program('mine'))
      await target.training.saveSession(session('s', 'mine'))
      const programs = [
        // Hand-edited: a new program reusing the id of a session already on this phone
        { program: program('clash'), sessions: [session('s', 'clash')], steps: [] },
        { program: program('good'), sessions: [], steps: [] },
      ]
      const result = await restoreRuns(target, buildBackup([], programs, 0))
      expect(result).toMatchObject({
        programsAdded: 1,
        problems: [{ kind: 'program', label: 'Half', cause: 'ids' }],
      })
      expect(await target.training.getProgram('good')).not.toBeNull()
      expect(await target.training.getProgram('clash')).toBeNull()
      expect((await target.training.getSession('s'))!.programId).toBe('mine')
    })

    it('stops on a storage failure instead of calling the file damaged', async () => {
      const target = repos()
      target.importProgram = async () => {
        throw new Error('disk full')
      }
      const programs = [{ program: program('p'), sessions: [], steps: [] }]
      await expect(restoreRuns(target, buildBackup([], programs, 0))).rejects.toThrow('disk full')
    })

    it('decides whether to share the last file again without reading the sessions', async () => {
      const store = repos()
      await store.training.createProgram(program('p'))
      const first = await backUpRuns(store, 0)
      let exported = 0
      const exportPrograms = store.exportPrograms
      store.exportPrograms = () => {
        exported++
        return exportPrograms()
      }
      await backUpRuns(store, 0, undefined, first.prepared)
      expect(exported).toBe(0)
      expect(share.reshareFile).toHaveBeenCalledOnce()
    })
  })
})

import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { MAX_NAME_LENGTH, TrainingError, type SessionStep } from '@/lib/training'
import { unavailableTrainingRepository } from '@/lib/db/trainingRepository'
import { followedProgramId, setFollowedProgram } from '@/lib/settings'
import { useTrainingStore } from '../training'

const program = { name: 'Half', goal: null, weeks: 3, startDate: null }
const easy = (week: number, title = 'Easy') => ({ week, type: 'easy' as const, title, notes: null })

describe('training store', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('creates a program with an id and the same creation and update time', async () => {
    const training = useTrainingStore()
    const id = await training.createProgram({ ...program, name: '  Half ' })
    const stored = (await training.getProgram(id))!
    expect(stored.name).toBe('Half')
    expect(stored.createdAt).toBe(stored.updatedAt)
  })

  it('gives a new program the least-used colour family unless one is picked (#209)', async () => {
    const training = useTrainingStore()
    const a = await training.createProgram(program)
    const b = await training.createProgram(program, 0)
    expect(await training.suggestedFamily()).toBe(1)
    const c = await training.createProgram(program)
    const families = await Promise.all(
      [a, b, c].map(async (id) => (await training.getProgram(id))!.colorFamily),
    )
    expect(families).toEqual([0, 0, 1])
  })

  it('moves a program to another family, keeps it when none is given, and refuses a bad one (#209)', async () => {
    const training = useTrainingStore()
    const id = await training.createProgram(program, 2)
    await training.updateProgram(id, { ...program, name: 'Renamed' })
    expect((await training.getProgram(id))!.colorFamily).toBe(2)
    const before = (await training.getProgram(id))!.updatedAt
    await training.updateProgram(id, program, 3)
    const after = (await training.getProgram(id))!
    expect(after.colorFamily).toBe(3)
    expect(after.updatedAt).toBeGreaterThan(before)
    await expect(training.updateProgram(id, program, 4 as never)).rejects.toThrow(TrainingError)
    await expect(training.createProgram(program, -1 as never)).rejects.toThrow(TrainingError)
    expect((await training.getProgram(id))!.colorFamily).toBe(3)
  })

  it('stops following a program when it is deleted, and only that one (#40)', async () => {
    const training = useTrainingStore()
    const a = await training.createProgram(program)
    const b = await training.createProgram(program)
    setFollowedProgram(a)
    await training.deleteProgram(b)
    expect(followedProgramId.value).toBe(a)
    await training.deleteProgram(a)
    expect(followedProgramId.value).toBeNull()
  })

  describe('duplicating a program (#253)', () => {
    const step = (id: string, over: Partial<SessionStep> = {}): SessionStep => ({
      id,
      sessionId: '',
      position: 0,
      kind: 'run',
      targetKind: 'duration',
      targetValue: 60,
      paceMin: null,
      paceMax: null,
      repetitions: null,
      span: null,
      ...over,
    })
    const repeat = { targetKind: 'none', targetValue: null, repetitions: 4, span: 2 } as const

    /** Two weeks, the first session with a repeat, the second one skipped */
    async function original() {
      const training = useTrainingStore()
      const id = await training.createProgram(
        { name: 'Half', goal: 'Sub 2:00', weeks: 3, startDate: '2026-01-05' },
        2,
      )
      const a = await training.saveSession(id, { ...easy(1, 'A'), notes: 'Slow' })
      const b = await training.saveSession(id, easy(1, 'B'))
      await training.saveSession(id, easy(2, 'C'))
      await training.replaceSteps(a, [
        step('warm', { kind: 'warmup', targetValue: 300 }),
        step('rep', { kind: 'repeat', ...repeat }),
        step('run', { paceMin: 300, paceMax: 330 }),
        step('walk', { kind: 'walk', targetKind: 'distance', targetValue: 100 }),
      ])
      await training.replaceSteps(b, [step('only')])
      await training.setSkipped(b, true)
      return { training, id }
    }

    /** A program's sessions and steps without the ids, to compare two programs */
    async function content(training: ReturnType<typeof useTrainingStore>, id: string) {
      const sessions = await training.listSessions(id)
      const steps = await training.loadProgramSteps(id)
      return sessions.map(({ week, position, type, title, notes, id: sid }) => ({
        week,
        position,
        type,
        title,
        notes,
        steps: (steps.get(sid) ?? []).map((s) => ({
          ...s,
          id: '',
          sessionId: '',
        })),
      }))
    }

    async function ids(training: ReturnType<typeof useTrainingStore>, id: string) {
      const sessions = (await training.listSessions(id)).map((s) => s.id)
      const steps = [...(await training.loadProgramSteps(id)).values()].flat().map((s) => s.id)
      return [id, ...sessions, ...steps]
    }

    it('copies the weeks, sessions and steps under new ids', async () => {
      const { training, id } = await original()
      const copy = await training.duplicateProgram(id)
      expect(await training.getProgram(copy)).toMatchObject({
        name: 'Half (copy)',
        goal: 'Sub 2:00',
        weeks: 3,
      })
      expect(await content(training, copy)).toEqual(await content(training, id))
      expect((await content(training, copy))[0]!.steps).toHaveLength(4)
      const all = [...(await ids(training, id)), ...(await ids(training, copy))]
      expect(all).toHaveLength(2 * (1 + 3 + 5))
      expect(new Set(all).size).toBe(all.length)
    })

    it('leaves the progress behind: no start date, skips or following, and a colour of its own', async () => {
      const { training, id } = await original()
      setFollowedProgram(id)
      const skipped = await training.skippedSessionIds()
      const copy = await training.duplicateProgram(id)
      expect(await training.getProgram(copy)).toMatchObject({ startDate: null, colorFamily: 0 })
      expect(skipped).toHaveLength(1)
      expect(await training.skippedSessionIds()).toEqual(skipped)
      expect(followedProgramId.value).toBe(id)
    })

    it('keeps a long name within the limit', async () => {
      const training = useTrainingStore()
      const id = await training.createProgram({ ...program, name: 'x'.repeat(MAX_NAME_LENGTH) })
      const { name } = (await training.getProgram(await training.duplicateProgram(id)))!
      expect(name).toHaveLength(MAX_NAME_LENGTH)
      expect(name.endsWith('x (copy)')).toBe(true)
    })

    it('keeps the two programs apart when one is changed or deleted', async () => {
      const { training, id } = await original()
      const before = await content(training, id)
      const copy = await training.duplicateProgram(id)
      const [first] = await training.listSessions(copy)
      await training.saveSession(copy, easy(1, 'Changed'), first!.id)
      await training.replaceSteps(first!.id, [])
      expect(await content(training, id)).toEqual(before)
      const changed = await content(training, copy)
      await training.deleteProgram(id)
      expect(await content(training, copy)).toEqual(changed)
    })

    it('refuses to copy a program that is gone', async () => {
      await expect(useTrainingStore().duplicateProgram('gone')).rejects.toThrow(TrainingError)
    })
  })

  it('refuses to save a program that breaks a rule, writing nothing', async () => {
    const training = useTrainingStore()
    await expect(training.createProgram({ ...program, name: '' })).rejects.toThrow(TrainingError)
    expect(await training.listPrograms()).toEqual([])
  })

  it('refuses to drop weeks that still hold sessions', async () => {
    const training = useTrainingStore()
    const id = await training.createProgram(program)
    await training.saveSession(id, easy(3))
    await expect(training.updateProgram(id, { ...program, weeks: 2 })).rejects.toThrow(
      /Week 3 and later still have 1 session/,
    )
    await training.updateProgram(id, { ...program, weeks: 5 })
    expect((await training.getProgram(id))!.weeks).toBe(5)
  })

  it('adds sessions at the end of their week, and a session moved to another week goes last there', async () => {
    const training = useTrainingStore()
    const id = await training.createProgram(program)
    const a = await training.saveSession(id, easy(1, 'A'))
    await training.saveSession(id, easy(2, 'B'))
    await training.saveSession(id, easy(1, 'C'))
    const titles = async () => (await training.listSessions(id)).map((s) => `${s.week}${s.title}`)
    expect(await titles()).toEqual(['1A', '1C', '2B'])

    await training.saveSession(id, easy(1, 'A edited'), a)
    expect(await titles()).toEqual(['1A edited', '1C', '2B'])
    await training.saveSession(id, easy(2, 'A'), a)
    expect(await titles()).toEqual(['1C', '2B', '2A'])
  })

  it('refuses a session outside the program weeks, or one that no longer exists', async () => {
    const training = useTrainingStore()
    const id = await training.createProgram(program)
    await expect(training.saveSession(id, easy(4))).rejects.toThrow(/week from 1 to 3/)
    await expect(training.saveSession(id, easy(1), 'gone')).rejects.toThrow(/no longer exists/)
    await expect(training.saveSession('gone', easy(1))).rejects.toThrow(/no longer exists/)
  })

  it('orders and checks steps before storing them, and a rest day drops its steps', async () => {
    const training = useTrainingStore()
    const id = await training.createProgram(program)
    const sid = await training.saveSession(id, easy(1))
    const step = (over: Partial<SessionStep>): SessionStep => ({
      id: crypto.randomUUID(),
      sessionId: 'ignored',
      position: 99,
      kind: 'run',
      targetKind: 'none',
      targetValue: null,
      paceMin: null,
      paceMax: null,
      repetitions: null,
      span: null,
      ...over,
    })
    await training.replaceSteps(sid, [step({ kind: 'warmup' }), step({ kind: 'cooldown' })])
    const steps = await training.loadSteps(sid)
    expect(steps.map((s) => [s.kind, s.position, s.sessionId])).toEqual([
      ['warmup', 0, sid],
      ['cooldown', 1, sid],
    ])
    await expect(training.replaceSteps(sid, [step({ repetitions: 2 })])).rejects.toThrow(
      TrainingError,
    )

    await training.saveSession(id, { ...easy(1), type: 'rest' }, sid)
    expect(await training.loadSteps(sid)).toEqual([])
  })

  it('saves steps as blocks, moving the program forward, and refuses a session that is gone', async () => {
    const training = useTrainingStore()
    const id = await training.createProgram(program)
    const sid = await training.saveSession(id, { ...easy(1), type: 'runwalk' })
    const step = (over: Partial<SessionStep>): SessionStep => ({
      id: 'x',
      sessionId: 'ignored',
      position: 9,
      kind: 'run',
      targetKind: 'duration',
      targetValue: 60,
      paceMin: null,
      paceMax: null,
      repetitions: null,
      span: null,
      ...over,
    })
    const before = (await training.getProgram(id))!.updatedAt
    await training.saveBlocks(sid, [
      {
        step: step({
          id: 'r',
          kind: 'repeat',
          repetitions: 6,
          targetKind: 'none',
          targetValue: null,
        }),
        children: [step({ id: 'run' }), step({ id: 'walk', kind: 'walk', targetValue: 120 })],
      },
    ])
    expect(await training.loadSteps(sid)).toMatchObject([
      { id: 'r', span: 2, position: 0, sessionId: sid },
      { id: 'run', position: 1 },
      { id: 'walk', kind: 'walk', position: 2 },
    ])
    expect((await training.loadBlocks(sid)).map((b) => b.children.length)).toEqual([2])
    expect((await training.getProgram(id))!.updatedAt).toBeGreaterThan(before)

    await training.deleteSession(sid)
    await expect(training.saveBlocks(sid, [])).rejects.toThrow('no longer exists')
  })

  it('passes the failure on when the database is unavailable', async () => {
    const training = useTrainingStore()
    training.useRepository(unavailableTrainingRepository(new Error('no db')))
    await expect(training.listPrograms()).rejects.toThrow('Database unavailable')
    await expect(training.createProgram(program)).rejects.toThrow('Database unavailable')
  })
})

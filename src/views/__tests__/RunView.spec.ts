import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import type { TrackPoint } from '@/lib/geo'
import { GpsError, startGps } from '@/lib/gps'
import { createMemoryRunRepository } from '@/lib/db/memoryRunRepository'
import { unavailableTrainingRepository } from '@/lib/db/trainingRepository'
import { setFollowedProgram, setSlowestWalk, setStepCoaching } from '@/lib/settings'
import type { SessionStep, SessionType } from '@/lib/training'
import type { RunStep } from '@/lib/stepProgress'
import { useRunStore } from '@/stores/run'
import { useTrainingStore } from '@/stores/training'
import RunView from '../RunView.vue'

vi.mock('@capacitor-community/keep-awake', () => ({
  KeepAwake: {
    isSupported: async () => ({ isSupported: false }),
    keepAwake: async () => {},
    allowSleep: async () => {},
  },
}))

// Capture the callbacks the view hands to GPS, so the test plays the GPS
const gps = vi.hoisted(() => ({
  onPoint: null as ((p: TrackPoint) => void) | null,
  onError: null as ((e: Error) => void) | null,
  stop: vi.fn<() => void>(),
}))
vi.mock('@/lib/gps', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/gps')>()),
  startGps: vi.fn<
    (onPoint: (p: TrackPoint) => void, onError: (e: Error) => void) => Promise<() => void>
  >(async (onPoint: (p: TrackPoint) => void, onError: (e: Error) => void) => {
    gps.onPoint = onPoint
    gps.onError = onError
    return gps.stop
  }),
  openAppSettings: vi.fn<() => Promise<void>>(async () => {}),
}))

// Spoken lines, to hear the pace coach; nothing is said out loud in the tests
const speech = vi.hoisted(() => ({ speak: vi.fn<(t: string) => Promise<void>>(async () => {}) }))
vi.mock('@/lib/speech', () => ({ speak: speech.speak, isSpeaking: () => false }))

// The simulator's motion source (GPS is simulated off the phone): count starts and stops
const simMotion = vi.hoisted(() => ({ stop: vi.fn<() => void>() }))
vi.mock('@/lib/simulateGps', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/simulateGps')>()),
  watchSimulatedMotion: vi.fn<() => () => void>(() => simMotion.stop),
}))

const nav = vi.hoisted(() => ({
  push: vi.fn<(to: unknown) => Promise<void>>(async () => {}),
  replace: vi.fn<(to: unknown) => Promise<void>>(async () => {}),
  query: {} as Record<string, string>,
}))
vi.mock('vue-router', () => ({ useRouter: () => nav, useRoute: () => ({ query: nav.query }) }))

const button = (wrapper: ReturnType<typeof mount>, label: string) =>
  wrapper.findAll('button').find((b) => b.text() === label)

async function start(wrapper: ReturnType<typeof mount>) {
  await button(wrapper, 'Start')!.trigger('click')
  await flushPromises()
}

// A screen left mounted would keep watching the shared settings and reach into the next test
enableAutoUnmount(afterEach)

describe('RunView', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    nav.query = {}
    setFollowedProgram(null)
  })

  it('walks through start, pause, resume and stop', async () => {
    const wrapper = mount(RunView)
    expect(wrapper.text()).toContain('00:00')

    await start(wrapper)
    expect(wrapper.attributes('data-status')).toBe('running')
    expect(button(wrapper, 'Stop')).toBeUndefined() // can't stop by accident mid-run

    await button(wrapper, 'Pause')!.trigger('click')
    expect(wrapper.attributes('data-status')).toBe('paused')
    expect(gps.stop).not.toHaveBeenCalled() // GPS stays on while paused

    await button(wrapper, 'Resume')!.trigger('click')
    expect(wrapper.attributes('data-status')).toBe('running')

    await button(wrapper, 'Pause')!.trigger('click')
    const id = useRunStore().runId
    await button(wrapper, 'Stop')!.trigger('click')
    await flushPromises()
    expect(gps.stop).toHaveBeenCalledOnce()
    // The run is saved and cleared, and its summary opens
    expect(wrapper.attributes('data-status')).toBe('idle')
    expect(nav.push).toHaveBeenCalledWith({ name: 'run-summary', params: { id } })
  })

  it('shows "Acquiring GPS" until the first usable fix', async () => {
    const wrapper = mount(RunView)
    await start(wrapper)
    expect(wrapper.text()).toContain('Acquiring GPS')

    gps.onPoint!({ lat: 52, lon: 4, timestamp: Date.now(), accuracy: 80 }) // too inaccurate
    await flushPromises()
    expect(wrapper.text()).toContain('Acquiring GPS')

    gps.onPoint!({ lat: 52, lon: 4, timestamp: Date.now(), accuracy: 5 })
    await flushPromises()
    expect(wrapper.text()).not.toContain('Acquiring GPS')
  })

  it('goes back to idle with a settings button when location is refused', async () => {
    const wrapper = mount(RunView)
    await start(wrapper)
    gps.onError!(new GpsError('denied', 'User denied location permission'))
    await flushPromises()

    expect(wrapper.attributes('data-status')).toBe('idle')
    expect(wrapper.text()).toContain('Location permission is needed')
    expect(button(wrapper, 'Open settings')).toBeDefined()
  })

  it('keeps a run in progress when location goes off mid-run', async () => {
    const wrapper = mount(RunView)
    await start(wrapper)
    gps.onPoint!({ lat: 52, lon: 4, timestamp: Date.now(), accuracy: 5 })
    gps.onError!(new GpsError('disabled', 'Location services disabled.'))
    await flushPromises()

    expect(wrapper.attributes('data-status')).toBe('running')
    expect(wrapper.text()).toContain('Location is off')
    // Auto-pause is off without GPS: a still phone would pause a run that could never resume
    expect(simMotion.stop).toHaveBeenCalledOnce()
  })

  it('deletes the run when location is refused before the first fix', async () => {
    const repo = createMemoryRunRepository()
    useRunStore().useRepository(repo)
    const wrapper = mount(RunView)
    await start(wrapper)
    gps.onError!(new GpsError('denied', 'User denied location permission'))
    await flushPromises()
    expect(await repo.findUnfinished()).toEqual([])
  })

  it('saves the run on Stop before opening its summary', async () => {
    const repo = createMemoryRunRepository()
    const run = useRunStore()
    run.useRepository(repo)
    const wrapper = mount(RunView)
    await start(wrapper)
    gps.onPoint!({ lat: 52, lon: 4, timestamp: Date.now(), accuracy: 5 })
    const id = run.runId!
    await button(wrapper, 'Pause')!.trigger('click')
    await button(wrapper, 'Stop')!.trigger('click')
    await flushPromises()

    expect((await repo.getRun(id))?.status).toBe('finished')
    expect(await repo.loadPoints(id)).toHaveLength(1)
  })

  it('stays on the run screen, paused, when saving on Stop fails', async () => {
    const repo = createMemoryRunRepository()
    const run = useRunStore()
    run.useRepository({
      ...repo,
      updateRun: vi.fn<() => Promise<void>>().mockRejectedValue(new Error('disk full')),
    })
    const wrapper = mount(RunView)
    await start(wrapper)
    await button(wrapper, 'Pause')!.trigger('click')
    await button(wrapper, 'Stop')!.trigger('click')
    await flushPromises()

    expect(nav.push).not.toHaveBeenCalled()
    expect(wrapper.attributes('data-status')).toBe('paused')
    expect(wrapper.text()).toContain('Not saving')
    expect(button(wrapper, 'Stop')).toBeDefined() // can try again
  })

  it('shows a recovered run and starts GPS on Resume', async () => {
    const repo = createMemoryRunRepository()
    await repo.createRun({
      id: 'r1',
      name: null,
      status: 'running',
      startedAt: 0,
      finishedAt: null,
      elapsedMs: 0,
      segment: 0,
      segmentStartedAt: 0,
      movingMs: 0,
      distanceM: 0,
      sessionId: null,
      recordingLostAt: null,
    })
    await repo.addPoint('r1', 0, { lat: 52, lon: 4, timestamp: 1000, accuracy: 5 })
    const run = useRunStore()
    run.useRepository(repo)
    await run.recover()

    const wrapper = mount(RunView)
    expect(wrapper.attributes('data-status')).toBe('paused')
    expect(wrapper.text()).toContain('Run recovered')
    expect(startGps).not.toHaveBeenCalled()

    await button(wrapper, 'Resume')!.trigger('click')
    await flushPromises()
    expect(wrapper.attributes('data-status')).toBe('running')
    expect(startGps).toHaveBeenCalledOnce()
    expect(wrapper.text()).not.toContain('Run recovered')
  })

  describe('training sessions (#40)', () => {
    /** A followed program: week 1 easy (done when `doneFirst`), a rest day, week 2 intervals */
    async function followed({ doneFirst = false, follow = true } = {}) {
      const training = useTrainingStore()
      const run = useRunStore()
      const programId = await training.createProgram({
        name: 'Half marathon',
        goal: null,
        weeks: 2,
        startDate: null,
      })
      const easy = await training.saveSession(programId, {
        week: 1,
        type: 'easy',
        title: '30 min easy',
        notes: null,
      })
      await training.saveSession(programId, { week: 1, type: 'rest', title: 'Rest', notes: null })
      const intervals = await training.saveSession(programId, {
        week: 2,
        type: 'intervals',
        title: '6×400 m',
        notes: null,
      })
      if (doneFirst) run.start(0, easy)
      if (doneFirst) await run.finish(1_000)
      if (follow) setFollowedProgram(programId)
      return { programId, easy, intervals }
    }

    it('offers the next session of the followed program next to a free run', async () => {
      const { easy } = await followed()
      const wrapper = mount(RunView)
      await flushPromises()
      expect(wrapper.text()).toContain('Next session · Week 1')
      expect(wrapper.text()).toContain('30 min easy')
      expect(wrapper.text()).toContain('Half marathon')
      expect(button(wrapper, 'Free run')).toBeDefined()

      await button(wrapper, 'Start session')!.trigger('click')
      await flushPromises()
      expect(useRunStore().sessionId).toBe(easy)
      expect(wrapper.text()).toContain('Week 1 · 30 min easy')
    })

    it('moves on to the next session once one is done, skipping rest days', async () => {
      await followed({ doneFirst: true })
      const wrapper = mount(RunView)
      await flushPromises()
      expect(wrapper.text()).toContain('Next session · Week 2')
      expect(wrapper.text()).toContain('6×400 m')
    })

    it('passes over a skipped session when offering the next one (#102)', async () => {
      const { easy } = await followed()
      await useTrainingStore().setSkipped(easy, true)
      const wrapper = mount(RunView)
      await flushPromises()
      expect(wrapper.text()).toContain('Next session · Week 2')
      expect(wrapper.text()).toContain('6×400 m')
    })

    it('starts a free run without a link', async () => {
      await followed()
      const wrapper = mount(RunView)
      await flushPromises()
      await button(wrapper, 'Free run')!.trigger('click')
      await flushPromises()
      expect(useRunStore().status).toBe('running')
      expect(useRunStore().sessionId).toBeNull()
    })

    it('offers the session picked with "Run this session", even when it is not the next one', async () => {
      const { intervals } = await followed({ follow: false })
      nav.query = { session: intervals }
      const wrapper = mount(RunView)
      await flushPromises()
      expect(wrapper.text()).toContain('Session · Week 2')
      await button(wrapper, 'Start session')!.trigger('click')
      await flushPromises()
      expect(useRunStore().sessionId).toBe(intervals)
    })

    it('says when every session is done, and offers a plain Start', async () => {
      const { intervals } = await followed({ doneFirst: true })
      const run = useRunStore()
      run.start(2_000, intervals)
      await run.finish(3_000)
      const wrapper = mount(RunView)
      await flushPromises()
      expect(wrapper.text()).toContain('All sessions done')
      expect(button(wrapper, 'Start')).toBeDefined()
      expect(button(wrapper, 'Start session')).toBeUndefined()
    })

    it('points to Training when no program is followed', async () => {
      const wrapper = mount(RunView)
      await flushPromises()
      expect(wrapper.text()).toContain('Follow a program in Training')
      expect(button(wrapper, 'Start')).toBeDefined()
    })

    it('names a session without a title from its steps, on the card and the run line (#143)', async () => {
      const training = useTrainingStore()
      const programId = await training.createProgram({
        name: 'Beginner',
        goal: null,
        weeks: 1,
        startDate: null,
      })
      const sid = await training.saveSession(programId, {
        week: 1,
        type: 'runwalk',
        title: '',
        notes: null,
      })
      const timed = (id: string, kind: SessionStep['kind'], position: number, seconds: number) =>
        ({
          id,
          sessionId: sid,
          position,
          kind,
          targetKind: 'duration',
          targetValue: seconds,
          paceMin: null,
          paceMax: null,
          repetitions: null,
          span: null,
        }) satisfies SessionStep
      await training.replaceSteps(sid, [
        {
          ...timed('r', 'repeat', 0, 0),
          targetKind: 'none',
          targetValue: null,
          repetitions: 8,
          span: 2,
        },
        timed('a', 'run', 1, 60),
        timed('b', 'walk', 2, 90),
      ])
      setFollowedProgram(programId)
      const wrapper = mount(RunView)
      await flushPromises()
      expect(wrapper.find('.session-card__title').text()).toBe('8× run 1:00 / walk 1:30')
      // The run line shows for a session without steps (else the step panel does): its type
      wrapper.unmount()
      await training.replaceSteps(sid, [])
      const again = mount(RunView)
      await flushPromises()
      expect(again.find('.session-card__title').text()).toBe('Run/walk')
      await button(again, 'Start session')!.trigger('click')
      await flushPromises()
      expect(again.find('.session-line').text()).toBe('Week 1 · Run/walk')
    })

    it('still starts a free run when the programs cannot be read', async () => {
      useTrainingStore().useRepository(unavailableTrainingRepository('broken'))
      setFollowedProgram('p')
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const wrapper = mount(RunView)
      await flushPromises()
      expect(wrapper.find('.session-card').exists()).toBe(false)
      expect(wrapper.text()).not.toContain('Follow a program')
      await start(wrapper)
      expect(useRunStore().status).toBe('running')
    })

    describe('choosing another session from the card (#148)', () => {
      const strip = (wrapper: ReturnType<typeof mount>) =>
        wrapper.find('button[aria-label="Choose another session"]')
      const choice = (wrapper: ReturnType<typeof mount>, title: string) =>
        wrapper.findAll('.choice').find((c) => c.text().includes(title))!

      async function openPicker(opts?: Parameters<typeof followed>[0]) {
        const ids = await followed(opts)
        const wrapper = mount(RunView)
        await flushPromises()
        await strip(wrapper).trigger('click')
        await flushPromises()
        return { ...ids, wrapper }
      }

      it('opens the picker from the strip only, not from the rest of the card', async () => {
        await followed()
        const wrapper = mount(RunView)
        await flushPromises()
        await wrapper.find('.session-card__info').trigger('click')
        expect(wrapper.find('.dialog').exists()).toBe(false)
        await strip(wrapper).trigger('click')
        await flushPromises()
        expect(wrapper.find('.dialog').attributes('aria-label')).toBe('Choose a session')
      })

      it('lists the followed program without rest days, marking next, done and skipped', async () => {
        const { intervals, wrapper } = await openPicker({ doneFirst: true })
        const choices = wrapper.findAll('.choice')
        expect(choices.map((c) => c.find('.choice__title').text())).toEqual([
          '30 min easy',
          '6×400 m',
        ])
        expect(choice(wrapper, '30 min easy').find('.choice__done').exists()).toBe(true)
        expect(choice(wrapper, '6×400 m').text()).toContain('Next')
        // The card's session is marked as the current one
        expect(choice(wrapper, '6×400 m').attributes('aria-current')).toBe('true')

        wrapper.unmount()
        const training = useTrainingStore()
        await training.setSkipped(intervals, true)
        const again = mount(RunView)
        await flushPromises()
        await strip(again).trigger('click')
        await flushPromises()
        expect(choice(again, '6×400 m').text()).toContain('Skipped')
      })

      it('puts a picked session on the card, ready to start', async () => {
        const { intervals, wrapper } = await openPicker()
        await choice(wrapper, '6×400 m').trigger('click')
        await flushPromises()
        expect(wrapper.find('.dialog').exists()).toBe(false)
        expect(nav.replace).toHaveBeenCalledExactlyOnceWith({
          name: 'run',
          query: { session: intervals },
        })

        // The route now carries the pick (the router itself is mocked here)
        wrapper.unmount()
        nav.query = { session: intervals }
        const again = mount(RunView)
        await flushPromises()
        expect(again.text()).toContain('Session · Week 2')
        await button(again, 'Start session')!.trigger('click')
        await flushPromises()
        expect(useRunStore().sessionId).toBe(intervals)
      })

      it('goes back to the next session when "Next" is picked', async () => {
        const { intervals } = await followed()
        nav.query = { session: intervals }
        const wrapper = mount(RunView)
        await flushPromises()
        expect(wrapper.text()).toContain('Session · Week 2')
        await strip(wrapper).trigger('click')
        await flushPromises()
        expect(choice(wrapper, '30 min easy').text()).toContain('Next')
        await choice(wrapper, '30 min easy').trigger('click')
        expect(nav.replace).toHaveBeenCalledExactlyOnceWith({ name: 'run' })
      })

      it('keeps the card as it was on Cancel or a tap outside', async () => {
        const { wrapper } = await openPicker()
        await button(wrapper, 'Cancel')!.trigger('click')
        expect(wrapper.find('.dialog').exists()).toBe(false)
        await strip(wrapper).trigger('click')
        await flushPromises()
        await wrapper.find('.backdrop').trigger('click')
        expect(wrapper.find('.dialog').exists()).toBe(false)
        expect(nav.replace).not.toHaveBeenCalled()
        expect(wrapper.text()).toContain('Next session · Week 1')
      })

      it('offers the strip on the "All sessions done" card too', async () => {
        const { intervals } = await followed({ doneFirst: true })
        const run = useRunStore()
        run.start(0, intervals)
        await run.finish(1_000)
        const wrapper = mount(RunView)
        await flushPromises()
        expect(wrapper.text()).toContain('All sessions done')
        await strip(wrapper).trigger('click')
        await flushPromises()
        // Nothing is next in a finished program, so no "Next" mark
        expect(wrapper.find('.choice__mark--next').exists()).toBe(false)
        await choice(wrapper, '30 min easy').trigger('click')
        expect(nav.replace).toHaveBeenCalledWith({
          name: 'run',
          query: { session: expect.any(String) },
        })
      })
    })
  })

  describe('opening the session from the card (#115)', () => {
    async function followedProgram() {
      const training = useTrainingStore()
      const programId = await training.createProgram({
        name: 'Half marathon',
        goal: null,
        weeks: 2,
        startDate: null,
      })
      const easy = await training.saveSession(programId, {
        week: 1,
        type: 'easy',
        title: '30 min easy',
        notes: null,
      })
      setFollowedProgram(programId)
      return { programId, easy }
    }

    it("opens the card's session view, marked as coming from the Run screen", async () => {
      const { programId, easy } = await followedProgram()
      const wrapper = mount(RunView)
      await flushPromises()
      await wrapper.find('.session-card__open').trigger('click')
      expect(nav.push).toHaveBeenCalledExactlyOnceWith({
        name: 'session',
        params: { id: programId, sid: easy },
        state: { fromRun: true },
      })
      expect(wrapper.find('.dialog').exists()).toBe(false)
    })

    it('leaves the ⇄ strip to the picker', async () => {
      await followedProgram()
      const wrapper = mount(RunView)
      await flushPromises()
      await wrapper.find('button[aria-label="Choose another session"]').trigger('click')
      expect(nav.push).not.toHaveBeenCalled()
    })

    it('has nothing to open on the "All sessions done" card', async () => {
      const { easy } = await followedProgram()
      const run = useRunStore()
      run.start(0, easy)
      await run.finish(1_000)
      const wrapper = mount(RunView)
      await flushPromises()
      expect(wrapper.text()).toContain('All sessions done')
      expect(wrapper.find('.session-card__open').exists()).toBe(false)
    })
  })

  describe('session steps (#101)', () => {
    let ids = 0
    const step = (over: Partial<SessionStep>): SessionStep => ({
      id: `st${ids++}`,
      sessionId: '',
      position: 0,
      kind: 'run',
      targetKind: 'none',
      targetValue: null,
      paceMin: null,
      paceMax: null,
      repetitions: null,
      span: null,
      ...over,
    })
    const timed = (kind: SessionStep['kind'], seconds: number) =>
      step({ kind, targetKind: 'duration', targetValue: seconds })

    /** Start a run of a followed session with these steps */
    async function runSession(steps: SessionStep[], type: SessionType = 'runwalk') {
      const training = useTrainingStore()
      const programId = await training.createProgram({
        name: 'Couch to 5K',
        goal: null,
        weeks: 1,
        startDate: null,
      })
      const id = await training.saveSession(programId, {
        week: 1,
        type,
        title: 'Run/walk 1',
        notes: null,
      })
      await training.replaceSteps(id, steps)
      setFollowedProgram(programId)
      const wrapper = mount(RunView)
      await flushPromises()
      await button(wrapper, 'Start session')!.trigger('click')
      await flushPromises()
      return wrapper
    }

    /** Move the run clock to this many seconds after the start */
    async function at(seconds: number) {
      const run = useRunStore()
      run.tick(run.startedAt! + seconds * 1000)
      await flushPromises()
    }

    const panel = (wrapper: ReturnType<typeof mount>) => wrapper.find('.step-panel')
    const warmupThenRepeat = () => [
      step({ kind: 'warmup' }),
      step({ kind: 'repeat', repetitions: 2, span: 2 }),
      timed('run', 60),
      timed('walk', 90),
    ]

    it('shows the step in large type, with the next step and the count', async () => {
      const wrapper = await runSession(warmupThenRepeat())
      expect(panel(wrapper).text()).toContain('Warm-up')
      expect(panel(wrapper).text()).toContain('1 / 5')
      expect(panel(wrapper).text()).toContain('In this step')
      expect(panel(wrapper).text()).toContain('Next: Run 1:00 · rep 1/2')
      // The panel takes the session line's place, and the totals step down a size
      expect(wrapper.find('.session-line').exists()).toBe(false)
      expect(wrapper.find('.stat--time .stat__value--small').exists()).toBe(true)
    })

    it('waits for Next step on a step without a target, and asks first', async () => {
      const wrapper = await runSession(warmupThenRepeat())
      await button(wrapper, 'Next step')!.trigger('click')
      const dialog = wrapper.find('.dialog')
      expect(dialog.text()).toContain('End warm-up?')
      expect(dialog.text()).toContain('Run 1:00 · rep 1/2 starts now')

      await button(wrapper, 'Keep')!.trigger('click')
      expect(wrapper.find('.dialog').exists()).toBe(false)
      expect(panel(wrapper).text()).toContain('Warm-up')

      await button(wrapper, 'Next step')!.trigger('click')
      await wrapper.find('.dialog .btn--danger').trigger('click')
      await flushPromises()
      expect(panel(wrapper).text()).toContain('Run · rep 1/2')
      expect(panel(wrapper).text()).toContain('2 / 5')
      expect(panel(wrapper).find('.step-panel__value').text()).toBe('1:00')
      // A step with a target moves on by itself: no button
      expect(button(wrapper, 'Next step')).toBeUndefined()
    })

    it('moves a timed step on from the run clock', async () => {
      const wrapper = await runSession([timed('run', 60), timed('walk', 90)])
      await at(45)
      expect(panel(wrapper).find('.step-panel__value').text()).toBe('0:15')
      await at(70)
      expect(panel(wrapper).text()).toContain('Walk')
      expect(panel(wrapper).text()).toContain('2 / 2')
      expect(panel(wrapper).find('.step-panel__value').text()).toBe('1:20')
      expect(useRunStore().runSteps.map((s) => s.position)).toEqual([0, 1])
    })

    it('hides Next step while paused', async () => {
      const wrapper = await runSession(warmupThenRepeat())
      await button(wrapper, 'Pause')!.trigger('click')
      expect(panel(wrapper).exists()).toBe(true)
      expect(button(wrapper, 'Next step')).toBeUndefined()
    })

    it('says "Session done" after the last step and keeps recording', async () => {
      const wrapper = await runSession([timed('run', 60)])
      await at(61)
      expect(panel(wrapper).text()).toContain('Session done')
      expect(panel(wrapper).text()).toContain('1 / 1')
      expect(useRunStore().status).toBe('running')
      expect(button(wrapper, 'Pause')).toBeDefined()
    })

    describe('bonus rounds (#285)', () => {
      const session = () => [
        step({ kind: 'repeat', repetitions: 2, span: 2 }),
        timed('run', 60),
        timed('walk', 40),
        timed('cooldown', 200),
      ]
      const bonusButton = (w: ReturnType<typeof mount>) =>
        panel(w)
          .findAll('button')
          .find((b) => b.text().startsWith('Bonus rounds'))
      const tap = async (w: ReturnType<typeof mount>, label: string) => {
        await w.find(`[aria-label="${label}"]`).trigger('click')
        await flushPromises()
      }

      it('adds rounds in advance and takes them back', async () => {
        const wrapper = await runSession(session())
        await bonusButton(wrapper)!.trigger('click')
        expect(wrapper.find('[role="dialog"]').exists()).toBe(true)
        expect(panel(wrapper).text()).toContain('1 / 5')
        await tap(wrapper, 'One more')
        await tap(wrapper, 'One more')
        expect(bonusButton(wrapper)!.text()).toBe('Bonus rounds: 2')
        expect(panel(wrapper).text()).toContain('1 / 9')
        await tap(wrapper, 'One less')
        await button(wrapper, 'Done')!.trigger('click')
        expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
        await at(210)
        expect(panel(wrapper).text()).toContain('Run · bonus 1')
        expect(bonusButton(wrapper)!.text()).toBe('Bonus rounds')
      })

      it('goes on with the cool-down until Start', async () => {
        const wrapper = await runSession(session())
        await at(230)
        expect(panel(wrapper).text()).toContain('Cool-down')
        await bonusButton(wrapper)!.trigger('click')
        await tap(wrapper, 'One more')
        expect(panel(wrapper).text()).toContain('Cool-down')
        await button(wrapper, 'Start bonus round')!.trigger('click')
        await flushPromises()
        expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
        expect(panel(wrapper).text()).toContain('Run · bonus 1')
        expect(bonusButton(wrapper)!.text()).toBe('Bonus rounds: 1')
      })

      it('gets the rounds back after the app was killed, also those not started', async () => {
        const repo = createMemoryRunRepository()
        useRunStore().useRepository(repo)
        const wrapper = await runSession(session())
        await bonusButton(wrapper)!.trigger('click')
        for (let i = 0; i < 3; i++) await tap(wrapper, 'One more')
        await at(210) // in bonus round 1
        const sessionId = useRunStore().sessionId
        const training = useTrainingStore()
        wrapper.unmount()

        const again = useRunStore()
        again.reset()
        expect(again.bonusRounds).toBe(0)
        await again.recover()
        expect(again).toMatchObject({ sessionId, bonusRounds: 3 })
        expect(training).toBe(useTrainingStore())
        const reopened = mount(RunView)
        await flushPromises()
        expect(panel(reopened).text()).toContain('Run · bonus 1')
        expect(panel(reopened).text()).toContain('5 / 11')
        expect(bonusButton(reopened)!.text()).toBe('Bonus rounds: 2')
      })

      it('has no button without a repeat', async () => {
        const wrapper = await runSession([timed('run', 60)])
        expect(bonusButton(wrapper)).toBeUndefined()
      })
    })

    it('shows the target pace on a step that has one (#103)', async () => {
      const wrapper = await runSession([
        step({ kind: 'run', targetKind: 'duration', targetValue: 60, paceMin: 330, paceMax: 360 }),
        timed('walk', 60),
      ])
      expect(panel(wrapper).find('.step-panel__target').text()).toBe('Target 5:30–6:00 /km')
      await at(61)
      expect(panel(wrapper).find('.step-panel__target').exists()).toBe(false)
    })

    describe('walk pace (#153)', () => {
      const DAY = 86_400_000
      /** Two earlier walks of 10 min at 10:00 /km: an 11:00 suggestion */
      async function addWalks(pace = 600) {
        const walk: RunStep = {
          position: 0,
          kind: 'walk',
          targetKind: 'duration',
          targetValue: 600,
          paceMin: null,
          paceMax: null,
          repetition: null,
          repetitions: null,
          startedElapsedMs: 0,
          startedDistanceM: 0,
          endedElapsedMs: 600_000,
          endedDistanceM: 600_000 / pace,
        }
        for (const daysAgo of [1, 2]) {
          const startedAt = Date.now() - daysAgo * DAY
          await useRunStore().importRun(
            {
              id: `walk-${pace}-${daysAgo}`,
              name: null,
              status: 'finished',
              startedAt,
              finishedAt: startedAt + 600_000,
              elapsedMs: 600_000,
              segment: 0,
              segmentStartedAt: null,
              movingMs: 600_000,
              distanceM: walk.endedDistanceM!,
              sessionId: null,
              recordingLostAt: null,
            },
            [],
            [walk],
          )
        }
      }

      /** Walk on at `secPerKm` for this many seconds, one tick a second */
      async function walkOn(seconds: number, secPerKm: number) {
        const run = useRunStore()
        const from = Math.round(run.elapsedMs / 1000)
        for (let s = from + 1; s <= from + seconds; s++) {
          run.distanceM += 1000 / secPerKm
          await at(s)
        }
      }

      beforeEach(() => {
        setStepCoaching('pace')
        setSlowestWalk({ on: true, typed: null })
      })

      afterEach(() => {
        setStepCoaching('steps')
        setSlowestWalk({ on: false, typed: null })
      })

      it('says "Walk faster" in a walk session once a walk slows below the suggested floor', async () => {
        await addWalks()
        await runSession([timed('walk', 600)], 'walk')
        // Fast walks saved mid-run would make the floor 7:40; it stays at 11:00 for this run
        await addWalks(400)
        await walkOn(40, 570) // brisk 9:30, under the 11:00 floor
        expect(speech.speak).not.toHaveBeenCalledWith('Walk faster')
        await walkOn(40, 750) // 12:30
        expect(speech.speak).toHaveBeenCalledWith('Walk faster')
      })

      it('leaves the walk breaks of a run/walk session alone', async () => {
        await addWalks()
        await runSession([timed('walk', 600)], 'runwalk')
        await walkOn(60, 750)
        expect(speech.speak).not.toHaveBeenCalledWith('Walk faster')
      })
    })

    it('shows no panel for a session without steps', async () => {
      const wrapper = await runSession([])
      expect(panel(wrapper).exists()).toBe(false)
      expect(wrapper.text()).toContain('Week 1 · Run/walk 1')
    })
  })

  it('warns when the run is not being saved', async () => {
    const run = useRunStore()
    const wrapper = mount(RunView)
    run.saveError = true
    await flushPromises()
    expect(wrapper.text()).toContain('Not saving')
  })
})

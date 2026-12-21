import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryRunRepository } from '@/lib/db/memoryRunRepository'
import type { RunRecord } from '@/lib/db/runRepository'
import { useRunStore } from '@/stores/run'
import { useTrainingStore } from '@/stores/training'
import { NO_PROGRAM_COLOR, sessionColor } from '@/lib/trainingColors'
import { setRunPeriodDefault } from '@/lib/settings'
import { buildRunSummary } from '@/lib/runSummary'
import { formatPace } from '@/lib/format'
import HistoryView from '../HistoryView.vue'

const link = {
  props: ['to'],
  template:
    "<a :class=\"to.name === 'heatmap' ? 'map-link' : 'row'\" :data-id=\"to.params?.id\"><slot /></a>",
}

const finished = (
  id: string,
  startedAt: number,
  distanceM: number,
  elapsedMs = 60_000,
): RunRecord => ({
  id,
  name: null,
  status: 'finished',
  startedAt,
  finishedAt: startedAt + 60_000,
  elapsedMs,
  segment: 0,
  segmentStartedAt: null,
  movingMs: 60_000,
  distanceM,
  sessionId: null,
  recordingLostAt: null,
})

const mountView = async () => {
  const wrapper = mount(HistoryView, { global: { stubs: { RouterLink: link } } })
  await flushPromises()
  return wrapper
}

describe('HistoryView', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    // The fixtures are from 1970: show all of them (the period has its own tests below)
    setRunPeriodDefault('all')
  })

  it('shows a bike icon on a bike ride only (#258)', async () => {
    const repo = createMemoryRunRepository()
    await repo.createRun(finished('run', 1000, 5000))
    await repo.createRun({ ...finished('ride', 2000, 20_000), activity: 'ride' })
    useRunStore().useRepository(repo)

    const rows = (await mountView()).findAll('.row')
    expect(rows.map((r) => r.find('[aria-label="Bike ride"]').exists())).toEqual([true, false])
  })

  it('lists finished runs, newest first, each linking to its summary', async () => {
    const repo = createMemoryRunRepository()
    await repo.createRun(finished('old', 1000, 5000))
    await repo.createRun(finished('new', 2000, 10_400))
    useRunStore().useRepository(repo)

    const rows = (await mountView()).findAll('.row')
    expect(rows.map((r) => r.attributes('data-id'))).toEqual(['new', 'old'])
    expect(rows[0]!.text()).toContain('10.40 km')
    expect(rows[0]!.text()).toContain('01:00')
    expect(rows[0]!.text()).toContain('0:06 /km')
  })

  it('shows a run by its name with the date below, else by its date', async () => {
    const repo = createMemoryRunRepository()
    await repo.createRun(finished('named', 2000, 5000))
    await repo.createRun(finished('plain', 1000, 5000))
    await repo.renameRun('named', 'Morning loop')
    useRunStore().useRepository(repo)

    const [named, plain] = (await mountView()).findAll('.row')
    expect(named!.find('.row__when').text()).toBe('Morning loop')
    expect(named!.find('.row__date').text()).toContain('·')
    expect(plain!.find('.row__when').text()).toContain('·')
    expect(plain!.find('.row__date').exists()).toBe(false)
  })

  it('shows a placeholder pace for a run too short to have one', async () => {
    const repo = createMemoryRunRepository()
    await repo.createRun(finished('short', 1000, 0))
    useRunStore().useRepository(repo)

    expect((await mountView()).find('.row').text()).toContain('--:-- /km')
  })

  it('shows the same pace as the run summary', async () => {
    const run = finished('a', 1000, 5000, 1_650_000)
    const repo = createMemoryRunRepository()
    await repo.createRun(run)
    useRunStore().useRepository(repo)

    const expected = formatPace(buildRunSummary(run, []).avgPaceSecPerKm)
    expect(expected).toBe('5:30')
    expect((await mountView()).find('.row').text()).toContain(`${expected} /km`)
  })

  it('shows an empty state', async () => {
    useRunStore().useRepository(createMemoryRunRepository())
    expect((await mountView()).text()).toContain('No runs yet')
  })

  it('shows an error with a retry when the list cannot be loaded', async () => {
    const repo = createMemoryRunRepository()
    const listFinished = vi
      .fn<() => Promise<RunRecord[]>>()
      .mockRejectedValueOnce(new Error('x'))
      .mockResolvedValue([])
    useRunStore().useRepository({ ...repo, listFinished })
    const wrapper = await mountView()
    expect(wrapper.text()).toContain('Could not load runs')

    await wrapper.find('button').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('No runs yet')
  })

  it('shows totals and records above the list', async () => {
    const repo = createMemoryRunRepository()
    await repo.createRun(finished('a', Date.now(), 5000, 1_500_000))
    await repo.createRun(finished('b', Date.now() - 1000, 10_000, 2_700_000))
    useRunStore().useRepository(repo)

    const stats = (await mountView()).find('.stats')
    expect(stats.text()).toContain('15.00 km')
    expect(stats.text()).toContain('2 runs')
    expect(stats.text()).toContain('Longest 10.00 km')
    expect(stats.text()).toContain('Best pace 4:30 /km')
  })

  it('hides the totals when there are no runs', async () => {
    useRunStore().useRepository(createMemoryRunRepository())
    expect((await mountView()).find('.stats').exists()).toBe(false)
  })

  it('links to the map of all routes when there are runs, and hides it when there are none', async () => {
    const repo = createMemoryRunRepository()
    useRunStore().useRepository(repo)
    expect((await mountView()).find('.map-link').exists()).toBe(false)

    await repo.createRun(finished('a', 1000, 5000))
    expect((await mountView()).find('.map-link').text()).toBe('Map of all routes')
  })

  describe('training cue (#181)', () => {
    /** A program with an easy and a long session, and a run of each plus a free run */
    async function seed() {
      const training = useTrainingStore()
      const programId = await training.createProgram({
        name: '10K plan',
        goal: null,
        weeks: 2,
        startDate: null,
      })
      const save = (week: number, type: 'easy' | 'long') =>
        training.saveSession(programId, { week, type, title: '', notes: null })
      const easy = await save(1, 'easy')
      const long = await save(2, 'long')
      const repo = createMemoryRunRepository()
      await repo.createRun({ ...finished('long', 3000, 10_000), sessionId: long })
      await repo.createRun({ ...finished('easy', 2000, 5000), sessionId: easy })
      await repo.createRun(finished('free', 1000, 5000))
      useRunStore().useRepository(repo)
      return { training, programId, long }
    }
    const css = (color: string) => {
      const el = document.createElement('span')
      el.style.background = color
      return el.style.background
    }
    const cues = async () =>
      (await mountView()).findAll('.row').map((r) => ({
        stripe: r.find<HTMLElement>('.row__stripe').element.style.background,
        text: r.find('.row__training').exists()
          ? r.find('.row__training').text().replace(/\s+/g, ' ')
          : null,
      }))

    it('shows the colour and the words of the session, and a free run in grey without words', async () => {
      await seed()
      expect(await cues()).toEqual([
        { stripe: css(sessionColor(0, 1, 2)), text: '10K plan · W2 S1 · Long' },
        { stripe: css(sessionColor(0, 0, 2)), text: '10K plan · W1 S1 · Easy' },
        { stripe: css(NO_PROGRAM_COLOR), text: null },
      ])
    })

    it('shows a run whose session or program was deleted as a free run', async () => {
      const { training, programId, long } = await seed()
      const grey = { stripe: css(NO_PROGRAM_COLOR), text: null }
      await training.deleteSession(long)
      const [first, second] = await cues()
      expect(first).toEqual(grey)
      expect(second!.text).toBe('10K plan · W1 S1 · Easy')
      await training.deleteProgram(programId)
      expect(await cues()).toEqual([grey, grey, grey])
    })

    it('shows no cue at all when the training data cannot be read', async () => {
      const { training } = await seed()
      vi.spyOn(training, 'listAllSessions').mockRejectedValue(new Error('x'))
      const wrapper = await mountView()
      expect(wrapper.findAll('.row')).toHaveLength(3)
      expect(wrapper.find('.row__stripe').exists()).toBe(false)
      expect(wrapper.find('.row__training').exists()).toBe(false)
    })
  })
})

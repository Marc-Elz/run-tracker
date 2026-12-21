import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryRunRepository } from '@/lib/db/memoryRunRepository'
import type { RunRecord } from '@/lib/db/runRepository'
import { useRunStore } from '@/stores/run'
import { useTrainingStore } from '@/stores/training'
import { unavailableTrainingRepository } from '@/lib/db/trainingRepository'
import { setHeatmapMode, setRunPeriodDefault } from '@/lib/settings'
import { NO_PROGRAM_COLOR, sessionColor } from '@/lib/trainingColors'
import HeatmapView from '../HeatmapView.vue'

const nav = vi.hoisted(() => ({
  push: vi.fn<(to: unknown) => Promise<void>>(async () => {}),
  replace: vi.fn<(to: unknown) => Promise<void>>(async () => {}),
  back: vi.fn<() => void>(),
}))
vi.mock('vue-router', () => ({ useRouter: () => nav }))

// MapLibre needs WebGL, which jsdom does not have; the map is checked in the browser and on the phone
const RoutesMap = {
  props: ['overviews', 'selectedId', 'mode', 'colors'],
  emits: ['tap'],
  template: `<div class="map-stub" :data-selected="selectedId" :data-mode="mode"
    :data-order="overviews.map((o) => o.runId).join(',')"
    :data-colors="overviews.map((o) => colors.get(o.runId)).join(',')"
  ><span class="stub-count">{{ overviews.length }}</span><slot /></div>`,
}

const finished = (id: string, startedAt: number, name: string | null = null): RunRecord => ({
  id,
  name,
  status: 'finished',
  startedAt,
  finishedAt: startedAt + 60_000,
  elapsedMs: 600_000,
  segment: 0,
  segmentStartedAt: null,
  movingMs: 600_000,
  distanceM: 2000,
  sessionId: null,
  recordingLostAt: null,
})

async function addRun(repo: ReturnType<typeof createMemoryRunRepository>, run: RunRecord) {
  await repo.createRun(run)
  for (let i = 0; i < 5; i++) {
    await repo.addPoint(run.id, 0, { lat: 52 + i * 0.0003, lon: 4, timestamp: i * 10_000 })
  }
}

const mountView = async () => {
  const wrapper = mount(HeatmapView, { global: { stubs: { RoutesMap } } })
  await flushPromises()
  // Building yields to the event loop between batches; wait for the loading text to go
  await vi.waitFor(() => expect(wrapper.find('[role="status"].message').exists()).toBe(false))
  return wrapper
}

const tap = async (wrapper: Awaited<ReturnType<typeof mountView>>, ids: string[]) => {
  wrapper.findComponent(RoutesMap).vm.$emit('tap', ids)
  await flushPromises()
}

describe('HeatmapView', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    // The fixtures are from 1970: show all of them (the period has its own tests below)
    setRunPeriodDefault('all')
  })

  it('draws every run that has a route and shows how many', async () => {
    const repo = createMemoryRunRepository()
    await addRun(repo, finished('a', 1000))
    await addRun(repo, finished('b', 2000))
    await repo.createRun(finished('empty', 3000)) // no GPS points: nothing to draw
    useRunStore().useRepository(repo)

    const wrapper = await mountView()
    expect(wrapper.find('.map-stub .stub-count').text()).toBe('2')
    expect(wrapper.find('.count').text()).toBe('2 runs')
  })

  it('shows an empty state when there is nothing to draw', async () => {
    useRunStore().useRepository(createMemoryRunRepository())
    const wrapper = await mountView()
    expect(wrapper.text()).toContain('No routes to show yet')
    expect(wrapper.find('.map-stub').exists()).toBe(false)
    expect(wrapper.find('.count').exists()).toBe(false)
  })

  it('shows an error with a retry when the routes cannot be loaded', async () => {
    const repo = createMemoryRunRepository()
    await addRun(repo, finished('a', 1000))
    vi.spyOn(repo, 'readOverviews').mockRejectedValueOnce(new Error('disk'))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    useRunStore().useRepository(repo)

    const wrapper = await mountView()
    expect(wrapper.text()).toContain('Could not load routes')
    await wrapper.find('.btn').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('.map-stub').exists()).toBe(true))
  })

  it('mentions runs that could not be drawn without blocking the map', async () => {
    const repo = createMemoryRunRepository()
    await addRun(repo, finished('a', 1000))
    await addRun(repo, finished('b', 2000))
    vi.spyOn(repo, 'loadPoints').mockRejectedValueOnce(new Error('disk'))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    useRunStore().useRepository(repo)

    const wrapper = await mountView()
    expect(wrapper.find('.skipped').text()).toBe('1 run could not be drawn')
    expect(wrapper.find('.map-stub .stub-count').text()).toBe('1')
  })

  it('shows a card for the tapped run and opens it', async () => {
    const repo = createMemoryRunRepository()
    await addRun(repo, finished('a', Date.UTC(2026, 9, 26, 7, 12), 'Evening loop'))
    useRunStore().useRepository(repo)

    const wrapper = await mountView()
    expect(wrapper.find('.card').exists()).toBe(false)
    await tap(wrapper, ['a'])
    expect(wrapper.find('.card').text()).toContain('Evening loop')
    expect(wrapper.find('.card').text()).toContain('2.00 km')
    expect(wrapper.find('.card').text()).toContain('5:00 /km')
    expect(wrapper.find('.pager').exists()).toBe(false)
    expect(wrapper.find('.map-stub').attributes('data-selected')).toBe('a')

    await wrapper.find('.btn--primary').trigger('click')
    expect(nav.push).toHaveBeenCalledWith({ name: 'run-summary', params: { id: 'a' } })
  })

  it('lists overlapping runs newest first and steps through them', async () => {
    const repo = createMemoryRunRepository()
    await addRun(repo, finished('old', 1000, 'Old'))
    await addRun(repo, finished('new', 3000, 'New'))
    await addRun(repo, finished('mid', 2000, 'Mid'))
    useRunStore().useRepository(repo)

    const wrapper = await mountView()
    await tap(wrapper, ['old', 'new', 'mid'])
    expect(wrapper.find('.card__name').text()).toBe('New')
    expect(wrapper.find('.pager__count').text()).toBe('1/3')

    await wrapper.find('[aria-label="Next run"]').trigger('click')
    expect(wrapper.find('.card__name').text()).toBe('Mid')
    await wrapper.find('[aria-label="Next run"]').trigger('click')
    await wrapper.find('[aria-label="Next run"]').trigger('click')
    expect(wrapper.find('.card__name').text()).toBe('New') // wraps around
    await wrapper.find('[aria-label="Previous run"]').trigger('click')
    expect(wrapper.find('.card__name').text()).toBe('Old')
    expect(wrapper.find('.map-stub').attributes('data-selected')).toBe('old')
  })

  it('clears the selection when the tap hits nothing', async () => {
    const repo = createMemoryRunRepository()
    await addRun(repo, finished('a', 1000))
    useRunStore().useRepository(repo)

    const wrapper = await mountView()
    await tap(wrapper, ['a'])
    await tap(wrapper, [])
    expect(wrapper.find('.card').exists()).toBe(false)
  })

  it('goes back in history', async () => {
    useRunStore().useRepository(createMemoryRunRepository())
    const wrapper = await mountView()
    window.history.replaceState({ back: '/history' }, '')
    await wrapper.find('.back').trigger('click')
    expect(nav.back).toHaveBeenCalled()
    expect(nav.replace).not.toHaveBeenCalled()
  })

  it('goes to History when there is nothing behind', async () => {
    useRunStore().useRepository(createMemoryRunRepository())
    const wrapper = await mountView()
    window.history.replaceState({}, '')
    await wrapper.find('.back').trigger('click')
    expect(nav.replace).toHaveBeenCalledWith({ name: 'history' })
    expect(nav.back).not.toHaveBeenCalled()
  })
})

describe('HeatmapView training colours (#209)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    setHeatmapMode('heat')
    setRunPeriodDefault('all')
  })

  /** Runs: a = W1 S1 easy and b = W2 S1 long of "Half", c without a program (oldest last) */
  async function setup() {
    const training = useTrainingStore()
    const half = await training.createProgram(
      { name: 'Half', goal: null, weeks: 2, startDate: null },
      1,
    )
    const s1 = await training.saveSession(half, { week: 1, type: 'easy', title: '', notes: null })
    const s2 = await training.saveSession(half, { week: 2, type: 'long', title: '', notes: null })
    const repo = createMemoryRunRepository()
    await addRun(repo, { ...finished('b', 2000, 'Long one'), sessionId: s2 })
    await addRun(repo, { ...finished('a', 1000, 'Easy one'), sessionId: s1 })
    await addRun(repo, finished('c', 500, 'Free one'))
    useRunStore().useRepository(repo)
    return { half }
  }

  const map = (wrapper: Awaited<ReturnType<typeof mountView>>) => wrapper.find('.map-stub')

  it('draws the oldest run first, so the newest is on top', async () => {
    await setup()
    const wrapper = await mountView()
    expect(map(wrapper).attributes('data-order')).toBe('c,a,b')
  })

  it('switches to training colours and remembers it, with a legend', async () => {
    await setup()
    const wrapper = await mountView()
    expect(map(wrapper).attributes('data-mode')).toBe('heat')
    expect(wrapper.find('.legend').exists()).toBe(false)

    await wrapper.find('.segment__btn:last-child').trigger('click')
    expect(map(wrapper).attributes('data-mode')).toBe('training')
    expect(map(wrapper).attributes('data-colors')).toBe(
      [NO_PROGRAM_COLOR, sessionColor(1, 0, 2), sessionColor(1, 1, 2)].join(','),
    )
    expect(wrapper.find('.legend').text()).toContain('Half')
    expect(wrapper.find('.legend').text()).toContain('No program')
    await wrapper.find('.legend__toggle').trigger('click')
    expect(wrapper.find('.legend__list').exists()).toBe(false)

    wrapper.unmount()
    const again = await mountView()
    expect(map(again).attributes('data-mode')).toBe('training')
  })

  it('filters by any programs and any session types, combined', async () => {
    await setup()
    const training = useTrainingStore()
    const ten = await training.createProgram(
      { name: 'Ten K', goal: null, weeks: 1, startDate: null },
      3,
    )
    // A program without runs is not offered
    await training.saveSession(ten, { week: 1, type: 'tempo', title: '', notes: null })
    const wrapper = await mountView()
    const option = (name: string) =>
      wrapper.findAll('.option').find((o) => o.find('.option__name').text() === name)!
    const order = () => map(wrapper).attributes('data-order')
    const chips = () => wrapper.findAll('.chip').map((c) => c.text())

    expect(wrapper.find('.chips').exists()).toBe(false)
    expect(wrapper.find('.tool__value').text()).toContain('All runs')
    await wrapper.find('.tool').trigger('click')
    // Only choices with runs: no Tempo, no program without runs
    expect(wrapper.findAll('.option').map((o) => o.find('.option__name').text())).toEqual([
      'All programs',
      'Half',
      'No program',
      'All types',
      'Easy',
      'Long',
    ])

    // Several picks in one go: the sheet stays open until Done
    await option('Half').trigger('click')
    await option('No program').trigger('click')
    expect(wrapper.find('.sheet').exists()).toBe(true)
    expect(order()).toBe('c,a,b')
    await option('Long').trigger('click')
    expect(order()).toBe('b')
    expect(wrapper.find('.count').text()).toBe('1 of 3 runs')
    expect(option('Half').attributes('aria-pressed')).toBe('true')
    expect(option('All programs').attributes('aria-pressed')).toBe('false')
    await wrapper.find('.sheet .btn--primary').trigger('click')
    expect(wrapper.find('.sheet').exists()).toBe(false)
    expect(wrapper.find('.tool__value').text()).toContain('3 filters on')
    expect(chips()).toEqual(['Half', 'No program', 'Long'])

    // A chip removes only itself
    await wrapper.findAll('.chip')[2]!.trigger('click')
    expect(chips()).toEqual(['Half', 'No program'])
    expect(order()).toBe('c,a,b')
    await wrapper.findAll('.chip')[1]!.trigger('click')
    expect(order()).toBe('a,b')
    expect(wrapper.find('.count').text()).toBe('2 of 3 runs')

    // "All programs" clears that group
    await wrapper.find('.tool').trigger('click')
    await option('All programs').trigger('click')
    expect(order()).toBe('c,a,b')
    expect(wrapper.find('.chips').exists()).toBe(false)

    wrapper.unmount()
    const again = await mountView()
    expect(map(again).attributes('data-order')).toBe('c,a,b')
  })

  it('folds the chips into one line and opens them again', async () => {
    await setup()
    const wrapper = await mountView()
    await wrapper.find('.tool').trigger('click')
    const option = (name: string) =>
      wrapper.findAll('.option').find((o) => o.find('.option__name').text() === name)!
    await option('Half').trigger('click')
    await option('Easy').trigger('click')
    await wrapper.find('.sheet .btn--primary').trigger('click')

    await wrapper.find('.chips__fold').trigger('click')
    expect(wrapper.findAll('.chip')).toHaveLength(1)
    expect(wrapper.find('.chip--summary').text()).toBe('Half, Easy')
    expect(wrapper.find('.chip--summary .chip__funnel').exists()).toBe(true)
    await wrapper.find('.chip--summary').trigger('click')
    expect(wrapper.findAll('.chip').map((c) => c.text())).toEqual(['Half', 'Easy'])

    // Still filtered on the next visit (#248), with the chips open again
    await wrapper.find('.chips__fold').trigger('click')
    wrapper.unmount()
    const again = await mountView()
    expect(again.findAll('.chip').map((c) => c.text())).toEqual(['Half', 'Easy'])
  })

  it('says so when no run matches, and shows all again in one tap', async () => {
    await setup()
    const wrapper = await mountView()
    await wrapper.find('.tool').trigger('click')
    const option = (name: string) =>
      wrapper.findAll('.option').find((o) => o.find('.option__name').text() === name)!
    await option('No program').trigger('click')
    await option('Easy').trigger('click')
    expect(map(wrapper).attributes('data-order')).toBe('')
    expect(wrapper.find('.nomatch').text()).toContain('No runs match these filters')
    await wrapper.find('.sheet .btn--primary').trigger('click')
    await wrapper.find('.nomatch .btn').trigger('click')
    expect(map(wrapper).attributes('data-order')).toBe('c,a,b')
    expect(wrapper.find('.nomatch').exists()).toBe(false)
  })

  it('names the program, week, session and type of the tapped run', async () => {
    await setup()
    const wrapper = await mountView()
    await tap(wrapper, ['b'])
    expect(wrapper.find('.card__session').text()).toMatch(/Half · W2 S1\s*· Long/)
    await tap(wrapper, ['c'])
    expect(wrapper.find('.card__session').text()).toBe('No program')
  })

  it('clears a selected run that the filter hides', async () => {
    await setup()
    const wrapper = await mountView()
    await tap(wrapper, ['c'])
    await wrapper.find('.tool').trigger('click')
    await wrapper
      .findAll('.option')
      .find((o) => o.find('.option__name').text() === 'Half')!
      .trigger('click')
    expect(wrapper.find('.card').exists()).toBe(false)
  })

  it('still shows every route in heat mode when programs cannot be read', async () => {
    await setup()
    setHeatmapMode('training')
    useTrainingStore().useRepository(unavailableTrainingRepository(new Error('no db')))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const wrapper = await mountView()
    expect(map(wrapper).find('.stub-count').text()).toBe('3')
    expect(map(wrapper).attributes('data-mode')).toBe('heat')
    expect(wrapper.text()).toContain('Training colours unavailable')
    expect(wrapper.find('.tool').exists()).toBe(false)
    expect(wrapper.find('.segment').exists()).toBe(false)
    await tap(wrapper, ['a'])
    expect(wrapper.find('.card__session').exists()).toBe(false)
  })
})

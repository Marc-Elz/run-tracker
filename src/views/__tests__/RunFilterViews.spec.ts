import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryRunRepository } from '@/lib/db/memoryRunRepository'
import { unavailableTrainingRepository } from '@/lib/db/trainingRepository'
import type { RunRecord } from '@/lib/db/runRepository'
import { setRunPeriodDefault } from '@/lib/settings'
import { usePeriodStore } from '@/stores/period'
import { useRunStore } from '@/stores/run'
import { useRunFilterStore } from '@/stores/runFilter'
import { useTrainingStore } from '@/stores/training'
import { monthOf } from '@/lib/runPeriod'
import ExportSummarySheet from '@/components/ExportSummarySheet.vue'
import HeatmapView from '../HeatmapView.vue'
import HistoryView from '../HistoryView.vue'

vi.mock('vue-router', () => ({
  useRouter: () => ({
    push: vi.fn<(to: unknown) => Promise<void>>(),
    replace: vi.fn<(to: unknown) => Promise<void>>(),
    back: vi.fn<() => void>(),
  }),
}))

// MapLibre needs WebGL, which jsdom does not have
const RoutesMap = {
  props: ['overviews', 'selectedId', 'mode', 'colors'],
  template: `<div class="map-stub">{{ overviews.map((o) => o.runId).join(',') }}</div>`,
}
const link = {
  props: ['to'],
  template:
    "<a :class=\"to.name === 'heatmap' ? 'map-link' : 'row'\" :data-id=\"to.params?.id\"><slot /></a>",
}

const DAY = 86_400_000
// Within this week and month, whatever day the tests run
const NOW = Date.now()
const OLD = NOW - 400 * DAY

const finished = (id: string, startedAt: number, distanceM: number, sessionId: string | null) =>
  ({
    id,
    name: null,
    status: 'finished',
    startedAt,
    finishedAt: startedAt + 600_000,
    elapsedMs: 600_000,
    segment: 0,
    segmentStartedAt: null,
    movingMs: 600_000,
    distanceM,
    sessionId,
    recordingLostAt: null,
  }) satisfies RunRecord

/** Today: long (4 km) and free (3 km). 400 days ago: easy (2 km). Long and easy are of "Half". */
async function setup() {
  const training = useTrainingStore()
  const half = await training.createProgram(
    { name: 'Half', goal: null, weeks: 2, startDate: null },
    1,
  )
  const session = (week: number, type: 'easy' | 'long') =>
    training.saveSession(half, { week, type, title: '', notes: null })
  const easy = await session(1, 'easy')
  const long = await session(2, 'long')
  const repo = createMemoryRunRepository()
  for (const r of [
    finished('long', NOW, 4000, long),
    finished('free', NOW - 1, 3000, null),
    finished('easy', OLD, 2000, easy),
  ]) {
    await repo.createRun(r)
    for (let i = 0; i < 5; i++) {
      const timestamp = r.startedAt + i * 10_000
      await repo.addPoint(r.id, 0, { lat: 52 + i * 0.0003, lon: 4, timestamp })
    }
  }
  useRunStore().useRepository(repo)
}

async function mountHistory() {
  const w = mount(HistoryView, { global: { stubs: { RouterLink: link } } })
  await flushPromises()
  return w
}

async function mountHeatmap() {
  const w = mount(HeatmapView, { global: { stubs: { RoutesMap } } })
  await vi.waitFor(() => expect(w.find('.map-stub').exists()).toBe(true))
  return w
}

const ids = (w: VueWrapper) => w.findAll('.row').map((r) => r.attributes('data-id'))
const chips = (w: VueWrapper) => w.findAll('.chip').map((c) => c.text())
const cards = (w: VueWrapper) => w.findAll('.stats__distance').map((c) => c.text())

async function pick(w: VueWrapper, ...names: string[]) {
  await w.find('.tool').trigger('click')
  for (const name of names) {
    await w
      .findAll('.option')
      .find((o) => o.find('.option__name').text() === name)!
      .trigger('click')
  }
  expect(w.find('.sheet').exists()).toBe(true)
}
const done = (w: VueWrapper) => w.find('.sheet .btn--primary').trigger('click')

describe('History run filter (#248)', () => {
  beforeEach(async () => {
    setActivePinia(createPinia())
    setRunPeriodDefault('all')
    await setup()
  })

  it('lists only the runs of the picked programs and types', async () => {
    const w = await mountHistory()
    expect(ids(w)).toEqual(['long', 'free', 'easy'])
    expect(w.find('.map-link').text()).toBe('Map of all routes')
    expect(w.find('.chips').exists()).toBe(false)

    await pick(w, 'Half')
    expect(ids(w)).toEqual(['long', 'easy'])
    await w
      .findAll('.option')
      .find((o) => o.text().startsWith('Easy'))!
      .trigger('click')
    expect(w.find('.sheet .btn--primary').text()).toBe('Done · 1 of 3 runs')
    await done(w)
    expect(w.find('.sheet').exists()).toBe(false)
    expect(ids(w)).toEqual(['easy'])
    expect(chips(w)).toEqual(['Half', 'Easy'])
    expect(w.find('.map-link').text()).toBe('Map of these routes')

    await w.findAll('.chip')[1]!.trigger('click')
    expect(ids(w)).toEqual(['long', 'easy'])
  })

  it('exports exactly the runs in the list, by filter and period (#302)', async () => {
    const w = await mountHistory()
    const exported = () =>
      (w.findComponent(ExportSummarySheet).props('runs') as RunRecord[]).map((r) => r.id)
    await w.find('.export').trigger('click')
    expect(exported()).toEqual(['long', 'free', 'easy'])

    await pick(w, 'Half')
    expect(exported()).toEqual(['long', 'easy'])
    usePeriodStore().choose({ from: monthOf(NOW), to: monthOf(NOW) })
    await flushPromises()
    expect(exported()).toEqual(['long'])
    expect(w.find('[aria-label="Export summary"]').text()).toContain('1 run')
  })

  it('offers runs without a program as their own option', async () => {
    const w = await mountHistory()
    await pick(w, 'No program')
    expect(ids(w)).toEqual(['free'])
  })

  it('combines with the period', async () => {
    setRunPeriodDefault('1y')
    const w = await mountHistory()
    await pick(w, 'Half')
    expect(ids(w)).toEqual(['long'])
    // Easy has no runs in this period, so it is not offered
    expect(w.findAll('.option__name').map((o) => o.text())).not.toContain('Easy')
  })

  it('narrows the period card and the records, not this week and this month', async () => {
    const w = await mountHistory()
    const before = cards(w)
    expect(before[2]).toBe('9.00 km')
    await pick(w, 'Easy')
    expect(cards(w)).toEqual([before[0], before[1], '2.00 km'])
    expect(w.find('.stats__records').text()).toContain('Longest 2.00 km')
    expect(w.find('.stats__records').text()).toContain('Best pace 5:00 /km')
  })

  it('says so when nothing matches, and clears only the filter in one tap', async () => {
    const w = await mountHistory()
    await pick(w, 'No program', 'Easy')
    await done(w)
    expect(ids(w)).toEqual([])
    expect(w.find('.empty').text()).toContain('No runs match these filters')
    await w.find('.empty .btn').trigger('click')
    expect(ids(w)).toEqual(['long', 'free', 'easy'])
  })

  it('keeps the period when the filter is cleared', async () => {
    setRunPeriodDefault('1y')
    const w = await mountHistory()
    await pick(w, 'No program', 'Long')
    await done(w)
    await w.find('.empty .btn').trigger('click')
    expect(ids(w)).toEqual(['long', 'free'])
    expect(usePeriodStore().chosen).toBeNull()
  })

  it('shares the filter with the heatmap, both ways', async () => {
    const history = await mountHistory()
    await pick(history, 'Half')
    history.unmount()

    const map = await mountHeatmap()
    expect(map.find('.map-stub').text()).toBe('easy,long')
    expect(chips(map)).toEqual(['Half'])
    await pick(map, 'Long')
    map.unmount()

    const again = await mountHistory()
    expect(chips(again)).toEqual(['Half', 'Long'])
    expect(ids(again)).toEqual(['long'])
  })

  it('never shows the other runs while a filter is on and the programs load', async () => {
    useRunFilterStore().toggleProgram(null)
    const seen = new Set<string | undefined>()
    const w = mount(HistoryView, { global: { stubs: { RouterLink: link } } })
    for (let i = 0; i < 20; i++) {
      await Promise.resolve()
      ids(w).forEach((id) => seen.add(id))
    }
    await flushPromises()
    ids(w).forEach((id) => seen.add(id))
    expect([...seen]).toEqual(['free'])
  })

  it('lists every run, without the filter, when programs cannot be read', async () => {
    useRunFilterStore().toggleProgram(null)
    useTrainingStore().useRepository(unavailableTrainingRepository(new Error('no db')))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const w = await mountHistory()
    expect(ids(w)).toEqual(['long', 'free', 'easy'])
    expect(w.find('.tool').exists()).toBe(false)
    expect(w.find('.chips').exists()).toBe(false)
    expect(w.find('.map-link').text()).toBe('Map of all routes')
  })
})

describe('test runs in History and on the routes map (#249)', () => {
  beforeEach(async () => {
    setActivePinia(createPinia())
    setRunPeriodDefault('all')
    await setup()
    await useRunStore().setTestRun('free', true)
  })

  const openTests = async (w: VueWrapper) => {
    await w.find('.tool').trigger('click')
    await w.find('.tests-line').trigger('click')
  }
  const choose = (w: VueWrapper, name: string) =>
    w
      .findAll('.option')
      .find((o) => o.find('.option__name').text() === name)!
      .trigger('click')

  it('leaves them out of the list, the totals, the records and the filter counts', async () => {
    const w = await mountHistory()
    expect(ids(w)).toEqual(['long', 'easy'])
    expect(cards(w)).toEqual(['4.00 km', '4.00 km', '6.00 km'])
    expect(w.find('.chips').exists()).toBe(false)
    expect(w.find('.test-tag').exists()).toBe(false)

    await w.find('.tool').trigger('click')
    expect(w.find('.tests-line').text()).toBe('1 test run hidden · Change')
    expect(w.findAll('.option__name').map((o) => o.text())).not.toContain('No program')
    expect(w.find('.sheet .btn--primary').text()).toBe('Done · 2 runs')
  })

  it('shows them with a label on Include, without counting them in this week and month', async () => {
    const w = await mountHistory()
    await openTests(w)
    await choose(w, 'Include')
    expect(ids(w)).toEqual(['long', 'free', 'easy'])
    expect(cards(w)).toEqual(['4.00 km', '4.00 km', '9.00 km'])
    expect(w.findAll('.row').map((r) => r.find('.test-tag').exists())).toEqual([false, true, false])
    expect(chips(w)).toEqual(['Include test runs'])

    await w.find('.chip').trigger('click')
    expect(ids(w)).toEqual(['long', 'easy'])
  })

  it('shows only them on Only, combined with the program filter, until cleared', async () => {
    const w = await mountHistory()
    await openTests(w)
    await choose(w, 'Only')
    expect(ids(w)).toEqual(['free'])
    useRunFilterStore().toggleProgram(useRunFilterStore().hasProgram(null) ? null : 'other')
    await flushPromises()
    expect(ids(w)).toEqual([])
    await w.find('.empty .btn').trigger('click')
    expect(useRunFilterStore().tests).toBe('hide')
    expect(ids(w)).toEqual(['long', 'easy'])
  })

  it('says so when there are only test runs, and shows them in one tap', async () => {
    await useRunStore().setTestRun('long', true)
    await useRunStore().setTestRun('easy', true)
    const w = await mountHistory()
    expect(w.find('.empty').text()).toContain('Only test runs here')
    await w.find('.empty .btn').trigger('click')
    expect(ids(w)).toEqual(['long', 'free', 'easy'])
  })

  it('keeps them hidden when programs cannot be read', async () => {
    useTrainingStore().useRepository(unavailableTrainingRepository(new Error('no db')))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const w = await mountHistory()
    expect(ids(w)).toEqual(['long', 'easy'])
  })

  it('has no test runs line when there are none', async () => {
    await useRunStore().setTestRun('free', false)
    const w = await mountHistory()
    await w.find('.tool').trigger('click')
    expect(w.find('.tests-line').exists()).toBe(false)
  })

  it('leaves them off the routes map, and labels one that is shown', async () => {
    const w = await mountHeatmap()
    expect(w.find('.map-stub').text()).toBe('easy,long')
    expect(w.find('.count').text()).toBe('2 runs')
    await openTests(w)
    await choose(w, 'Only')
    expect(w.find('.map-stub').text()).toBe('free')
    w.findComponent(RoutesMap).vm.$emit('tap', ['free'])
    await flushPromises()
    expect(w.find('.card .test-tag').exists()).toBe(true)
  })
})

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

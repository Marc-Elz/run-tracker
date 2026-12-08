import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryRunRepository } from '@/lib/db/memoryRunRepository'
import type { RunRecord } from '@/lib/db/runRepository'
import { useRunStore } from '@/stores/run'
import { setRunPeriodDefault } from '@/lib/settings'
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
  template: `<div class="map-stub"><span class="stub-count">{{ overviews.length }}</span><slot /></div>`,
}
const link = {
  props: ['to'],
  template: "<a :class=\"to.name === 'heatmap' ? 'map-link' : 'row'\"><slot /></a>",
}

const NOW = new Date(2026, 11, 8, 12).getTime()
const at = (year: number, month: number) => new Date(year, month, 15, 8).getTime()

const finished = (id: string, startedAt: number, distanceM = 2000): RunRecord => ({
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
  sessionId: null,
  recordingLostAt: null,
})

/** Runs with a short route each, so the heatmap can draw them */
async function useRuns(runs: RunRecord[]) {
  const repo = createMemoryRunRepository()
  for (const run of runs) {
    await repo.createRun(run)
    for (let i = 0; i < 5; i++) {
      await repo.addPoint(run.id, 0, {
        lat: 52 + i * 0.0003,
        lon: 4,
        timestamp: run.startedAt + i * 10_000,
      })
    }
  }
  useRunStore().useRepository(repo)
}

async function mountHeatmap() {
  const wrapper = mount(HeatmapView, { global: { stubs: { RoutesMap } } })
  await flushPromises()
  await vi.waitFor(() => expect(wrapper.find('[role="status"].message').exists()).toBe(false))
  return wrapper
}

async function mountHistory() {
  const wrapper = mount(HistoryView, { global: { stubs: { RouterLink: link } } })
  await flushPromises()
  return wrapper
}

const label = (w: VueWrapper) => w.find('.period__label').text()
const button = (w: VueWrapper, text: string) =>
  w.findAll('.period button').find((b) => b.text() === text)

/** Drag a handle to a month: what the browser does on input */
async function drag(w: VueWrapper, handle: 'start' | 'end', year: number, month: number) {
  const input = w.find(`input[aria-label="Period ${handle}"]`)
  ;(input.element as HTMLInputElement).value = String(year * 12 + month)
  await input.trigger('input')
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  setRunPeriodDefault('1y')
  setActivePinia(createPinia())
})

afterEach(() => vi.useRealTimers())

describe('heatmap period (#229)', () => {
  it('opens on the last year, and shows all time or the default again in one tap', async () => {
    await useRuns([finished('old', at(2020, 3)), finished('new', at(2026, 10))])
    const w = await mountHeatmap()
    expect(label(w)).toBe('Jan 2026 – Dec 2026')
    expect(w.find('.stub-count').text()).toBe('1')
    expect(w.find('.count').text()).toBe('1 of 2 runs')
    expect(button(w, 'Default')).toBeUndefined()

    await button(w, 'All')!.trigger('click')
    expect(label(w)).toBe('Apr 2020 – Dec 2026')
    expect(w.find('.stub-count').text()).toBe('2')
    expect(button(w, 'All')).toBeUndefined()

    await button(w, 'Default')!.trigger('click')
    expect(w.find('.stub-count').text()).toBe('1')
  })

  it('follows either handle, month by month', async () => {
    await useRuns([
      finished('a', at(2020, 3)),
      finished('b', at(2021, 6)),
      finished('c', at(2026, 10)),
    ])
    const w = await mountHeatmap()
    await drag(w, 'start', 2020, 3)
    expect(w.find('.stub-count').text()).toBe('3')
    await drag(w, 'end', 2021, 6)
    expect(label(w)).toBe('Apr 2020 – Jul 2021')
    expect(w.find('.stub-count').text()).toBe('2')
    // Pushed past the start, the end stops there
    await drag(w, 'end', 2019, 0)
    expect(label(w)).toBe('Apr 2020')
    expect(w.find('.stub-count').text()).toBe('1')
  })

  it('says when the period has no runs, and offers all time', async () => {
    await useRuns([finished('a', at(2020, 3)), finished('b', at(2021, 6))])
    const w = await mountHeatmap()
    expect(w.find('.nomatch').text()).toContain('No runs in Jan 2026 – Dec 2026')
    await w.find('.nomatch button').trigger('click')
    expect(w.find('.stub-count').text()).toBe('2')
    expect(w.find('.nomatch').exists()).toBe(false)
  })

  it('has no slider when every run is from this month', async () => {
    await useRuns([finished('a', at(2026, 11)), finished('b', NOW - 3_600_000)])
    const w = await mountHeatmap()
    expect(w.find('.period').exists()).toBe(false)
    expect(w.find('.stub-count').text()).toBe('2')
  })
})

describe('History period (#229)', () => {
  it('limits the list, the period card and the records, not this week and month', async () => {
    await useRuns([
      finished('old', at(2020, 3), 10_000),
      finished('new', at(2026, 10), 3000),
      finished('today', NOW - 3_600_000, 2000),
    ])
    const w = await mountHistory()
    expect(label(w)).toBe('Jan 2026 – Dec 2026')
    expect(w.findAll('.row')).toHaveLength(2)
    const cards = w.findAll('.stats__period')
    expect(cards[0]!.text()).toContain('1 run') // this week: today's run
    expect(cards[2]!.text()).toContain('Jan 2026 – Dec 2026')
    expect(cards[2]!.text()).toContain('2 runs')
    expect(w.find('.stats__records').text()).toContain('Longest 3.00 km')
    expect(w.find('.map-link').text()).toBe('Map of these routes')

    await button(w, 'All')!.trigger('click')
    expect(w.findAll('.row')).toHaveLength(3)
    expect(w.findAll('.stats__period')[2]!.text()).toContain('All time')
    expect(w.find('.stats__records').text()).toContain('Longest 10.00 km')
    expect(w.find('.map-link').text()).toBe('Map of all routes')
  })

  it('says when the period has no runs, and offers all time', async () => {
    await useRuns([finished('a', at(2020, 3)), finished('b', at(2021, 6))])
    const w = await mountHistory()
    expect(w.text()).toContain('No runs in Jan 2026 – Dec 2026')
    expect(w.findAll('.row')).toHaveLength(0)
    await w
      .findAll('button')
      .find((b) => b.text() === 'Show all time')!
      .trigger('click')
    expect(w.findAll('.row')).toHaveLength(2)
  })

  it('shares the period with the heatmap', async () => {
    await useRuns([
      finished('a', at(2020, 3)),
      finished('b', at(2021, 6)),
      finished('c', at(2026, 10)),
    ])
    const history = await mountHistory()
    await drag(history, 'start', 2020, 0)
    await drag(history, 'end', 2020, 11)
    expect(history.findAll('.row')).toHaveLength(1)
    const map = await mountHeatmap()
    expect(label(map)).toBe('Apr 2020 – Dec 2020')
    expect(map.find('.stub-count').text()).toBe('1')
  })
})

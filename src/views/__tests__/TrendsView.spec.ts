import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryRunRepository } from '@/lib/db/memoryRunRepository'
import type { RunRecord } from '@/lib/db/runRepository'
import { loadTrendCards, setRunPeriodDefault, setTrendCard, trendCards } from '@/lib/settings'
import { usePeriodStore } from '@/stores/period'
import { useRunStore } from '@/stores/run'
import TrendsView from '../TrendsView.vue'

// A Monday, with no run yet this week
const NOW = new Date(2026, 11, 21, 12).getTime()
const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 8).getTime()

const finished = (startedAt: number, distanceM = 5000, extra: Partial<RunRecord> = {}) => ({
  id: String(startedAt),
  name: null,
  status: 'finished' as const,
  startedAt,
  finishedAt: startedAt + 600_000,
  elapsedMs: 600_000,
  segment: 0,
  segmentStartedAt: null,
  movingMs: 600_000,
  distanceM,
  sessionId: null,
  recordingLostAt: null,
  ...extra,
})

async function open(runs: RunRecord[]) {
  const repo = createMemoryRunRepository()
  for (const run of runs) await repo.createRun(run)
  useRunStore().useRepository(repo)
  const wrapper = mount(TrendsView)
  await flushPromises()
  return wrapper
}

const RUNS = [
  finished(at(2024, 5, 14), 9000),
  finished(at(2026, 12, 8), 6000),
  finished(at(2026, 12, 15), 4000),
  finished(at(2026, 12, 19), 8000),
]

const lines = (w: VueWrapper) => w.findAll('.card__picked').map((p) => p.text())
const button = (w: VueWrapper, text: string) => w.findAll('button').find((b) => b.text() === text)!

// A screen left mounted would redraw in the next test and make its own store the active one again
enableAutoUnmount(afterEach)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  const stored = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => void stored.set(k, v),
    removeItem: (k: string) => void stored.delete(k),
  })
  trendCards.value = {}
  setRunPeriodDefault('1y')
  setActivePinia(createPinia())
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('Trends (#239)', () => {
  it('opens on the newest day and week with a run, and the streak', async () => {
    const w = await open(RUNS)
    expect(w.findAll('h2').map((h) => h.text())).toEqual(['Days with a run', 'Distance per week'])
    expect(w.find('.head__streak').text()).toBe('2-week streak')
    expect(lines(w)[0]).toMatch(/^Sat,? 19 Dec · 8\.0 km · 1 run$/)
    expect(lines(w)[1]).toBe('12.0 km · 2 runs · week of 14 Dec')
    // Each day from Monday 29 Dec 2025 to today, and each week
    expect(w.findAll('.calendar .day')).toHaveLength(358)
    expect(w.findAll('.bar')).toHaveLength(52)
  })

  it('picks another day or bar with the arrow keys, and stays inside the graph', async () => {
    const w = await open(RUNS)
    const [calendar, bars] = w.findAll('[role="slider"]')
    await calendar!.trigger('keydown', { key: 'ArrowUp' })
    expect(lines(w)[0]).toMatch(/^Fri,? 18 Dec · no runs$/)
    await bars!.trigger('keydown', { key: 'ArrowRight' })
    expect(lines(w)[1]).toBe('0.0 km · no runs · week of 21 Dec')
    await bars!.trigger('keydown', { key: 'ArrowRight' })
    expect(bars!.attributes('aria-valuenow')).toBe('52')
  })

  it('follows the shared period, by month when it is long, and keeps the streak', async () => {
    const w = await open(RUNS)
    await button(w, 'All').trigger('click')
    expect(w.findAll('h2')[1]!.text()).toBe('Distance per month')
    expect(w.find('.head__streak').text()).toBe('2-week streak')
    expect(w.findAll('.bar')).toHaveLength(32)
    expect(lines(w)[1]).toBe('18.0 km · 3 runs · Dec 2026')

    // Picked elsewhere, as on History
    const may2024 = 2024 * 12 + 4
    usePeriodStore().choose({ from: may2024, to: may2024 })
    await flushPromises()
    expect(w.find('.head__streak').text()).toBe('2-week streak')
    expect(lines(w)[0]).toMatch(/^Tue,? 14 May 2024 · 9\.0 km · 1 run$/)
  })

  it('shows no streak after a week off', async () => {
    const w = await open([finished(at(2026, 12, 8))])
    expect(w.find('h2').text()).toBe('Days with a run')
    expect(w.find('.head__streak').exists()).toBe(false)
  })

  it('leaves out test runs and bike rides', async () => {
    const w = await open([
      ...RUNS,
      finished(at(2026, 12, 20), 50_000, { activity: 'ride' }),
      finished(at(2026, 12, 16), 1000, { test: true }),
    ])
    expect(lines(w)[1]).toBe('12.0 km · 2 runs · week of 14 Dec')
  })

  it('turns graphs off and on, and remembers it', async () => {
    const w = await open(RUNS)
    await button(w, 'Choose graphs').trigger('click')
    await button(w, 'Days with a run').trigger('click')
    expect(w.find('.calendar').exists()).toBe(false)
    expect(loadTrendCards()).toEqual({ calendar: false })
    await button(w, 'Distance per week or month').trigger('click')
    expect(w.text()).toContain('All graphs are off')
    await button(w, 'Days with a run').trigger('click')
    expect(w.find('.calendar').exists()).toBe(true)
    // Back at its default, so nothing is stored for it
    expect(loadTrendCards()).toEqual({ distance: false })
    await button(w, 'Done').trigger('click')
    expect(w.find('[role="dialog"]').exists()).toBe(false)
  })

  it('reads an unusable stored choice as the defaults', () => {
    for (const stored of ['{', '"x"', '{"calendar":"no","other":false}']) {
      localStorage.setItem('run-tracker.trend-cards', stored)
      expect(loadTrendCards()).toEqual({})
    }
    setTrendCard('calendar', false)
    expect(loadTrendCards()).toEqual({ calendar: false })
  })

  it('says so when there is nothing to show', async () => {
    expect((await open([])).text()).toContain('No runs yet')
    const tests = await open([finished(NOW, 1000, { test: true })])
    expect(tests.text()).toContain("Test runs and bike rides don't count here")
    expect(tests.find('.period').exists()).toBe(false)
  })

  it('offers all time when the period has no runs', async () => {
    const w = await open(RUNS)
    const june2024 = 2024 * 12 + 5
    usePeriodStore().choose({ from: june2024, to: june2024 })
    await flushPromises()
    expect(w.text()).toContain('No runs in Jun 2024')
    await button(w, 'Show all time').trigger('click')
    expect(w.findAll('.bar')).toHaveLength(32)
  })

  it('offers a retry when the runs could not be read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const list = vi.spyOn(useRunStore(), 'listFinished').mockRejectedValueOnce(new Error('locked'))
    const w = mount(TrendsView)
    await flushPromises()
    expect(w.text()).toContain('Could not load runs')
    list.mockResolvedValueOnce(RUNS)
    await button(w, 'Retry').trigger('click')
    await flushPromises()
    expect(w.find('.bar').exists()).toBe(true)
    warn.mockRestore()
  })
})

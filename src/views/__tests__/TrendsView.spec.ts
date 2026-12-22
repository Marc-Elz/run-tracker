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
  // The two cards of #266 have their own tests below
  beforeEach(() => {
    setTrendCard('pace', false)
    setTrendCard('longest', false)
    setTrendCard('distance', true)
  })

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
    expect(loadTrendCards()).toEqual({
      calendar: false,
      pace: false,
      longest: false,
      distance: true,
    })
    await button(w, 'Distance per week or month').trigger('click')
    expect(w.text()).toContain('All graphs are off')
    await button(w, 'Days with a run').trigger('click')
    expect(w.find('.calendar').exists()).toBe(true)
    // Back at its default, so nothing is stored for it
    expect(loadTrendCards()).toEqual({ pace: false, longest: false })
    await button(w, 'Done').trigger('click')
    expect(w.find('[role="dialog"]').exists()).toBe(false)
  })

  it('reads an unusable stored choice as the defaults', () => {
    trendCards.value = {}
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

describe('Running pace and longest unbroken run (#266)', () => {
  /** 5 min walking, then `runMin` running at 6:00 /km, a fix every 5 s */
  function points(startedAt: number, runMin: number) {
    let metres = 0
    return Array.from({ length: (5 + runMin) * 12 + 1 }, (_, i) => {
      if (i > 0) metres += 5 * (i <= 60 ? 1.4 : 1000 / 360)
      return { segment: 0, lat: 53 + metres / 111_195, lon: 6, timestamp: startedAt + i * 5000 }
    })
  }
  const jog = (startedAt: number, runMin: number, extra: Partial<RunRecord> = {}) => ({
    run: finished(startedAt, 420 + (runMin * 60_000) / 360, {
      elapsedMs: (5 + runMin) * 60_000,
      ...extra,
    }),
    points: points(startedAt, runMin),
  })

  async function openWith(runs: ReturnType<typeof jog>[]) {
    const repo = createMemoryRunRepository()
    for (const { run, points } of runs) await repo.importRun(run, points)
    useRunStore().useRepository(repo)
    const loadPoints = vi.spyOn(repo, 'loadPoints')
    return { w: mount(TrendsView), loadPoints }
  }
  const settled = (w: VueWrapper) =>
    vi.waitFor(() => {
      expect(w.text()).not.toContain('Loading…')
      expect(w.text()).not.toContain('Working out')
      expect(w.find('h2').exists()).toBe(true)
    })
  const JOGS = [
    jog(at(2026, 11, 24), 10),
    jog(at(2026, 12, 1), 12),
    jog(at(2026, 12, 15), 10),
    jog(at(2026, 12, 19), 20),
  ]

  it('shows both by default, and distance only once it is chosen', async () => {
    const { w } = await openWith(JOGS)
    await settled(w)
    const titles = () => w.findAll('h2').map((h) => h.text())
    expect(titles()).toEqual(['Days with a run', 'Pace while running', 'Longest unbroken run'])
    expect(lines(w)[1]).toMatch(/^6:0\d \/km · week of 14 Dec$/)
    expect(w.find('.legend').text()).toMatch(/Running 6:0\d.*Whole run 6:\d\d/)
    expect(lines(w)[2]).toBe('20 min · week of 14 Dec')

    await button(w, 'Choose graphs').trigger('click')
    await button(w, 'Distance per week or month').trigger('click')
    expect(titles()).toContain('Distance per week')
  })

  it('breaks both lines at a week without runs, and says so when it is picked', async () => {
    const { w } = await openWith(JOGS)
    await settled(w)
    // Two weeks in a row, a week off, and the week of 14 Dec on its own
    expect(w.findAll('.pace--running polyline')).toHaveLength(1)
    expect(w.findAll('.pace--whole polyline')).toHaveLength(1)
    expect(w.findAll('.pace--running circle')).toHaveLength(3)

    const [, pace, longest] = w.findAll('[role="slider"]')
    await pace!.trigger('keydown', { key: 'ArrowLeft' })
    expect(lines(w)[1]).toBe('no runs · week of 7 Dec')
    expect(w.find('.legend').text()).toContain('Running –')
    await longest!.trigger('keydown', { key: 'ArrowLeft' })
    expect(lines(w)[2]).toBe('no runs · week of 7 Dec')
    const bars = w.findAll('.bar')
    expect(bars[bars.length - 3]!.attributes('height')).toBe('0')
  })

  it('leaves out test runs and bike rides, without reading their points', async () => {
    const { w, loadPoints } = await openWith([
      ...JOGS,
      jog(at(2026, 12, 16), 40, { activity: 'ride' }),
      jog(at(2026, 12, 17), 50, { test: true }),
    ])
    await settled(w)
    expect(lines(w)[2]).toBe('20 min · week of 14 Dec')
    expect(loadPoints).toHaveBeenCalledTimes(4)
  })

  it('does not read any points while both are off', async () => {
    setTrendCard('pace', false)
    setTrendCard('longest', false)
    const { w, loadPoints } = await openWith(JOGS)
    await flushPromises()
    expect(loadPoints).not.toHaveBeenCalled()
    await button(w, 'Choose graphs').trigger('click')
    await button(w, 'Longest unbroken run').trigger('click')
    await settled(w)
    expect(lines(w)[1]).toBe('20 min · week of 14 Dec')
  })

  it('says so when there is no running in the period', async () => {
    const { w } = await openWith([jog(at(2026, 12, 15), 0)])
    await settled(w)
    expect(w.text().match(/No running in this period/g)).toHaveLength(2)
  })

  it('names runs that could not be read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { w, loadPoints } = await openWith(JOGS)
    loadPoints.mockRejectedValueOnce(new Error('disk'))
    await settled(w)
    expect(w.findAll('.card__note').map((n) => n.text())).toEqual([
      '1 run could not be read',
      '1 run could not be read',
    ])
    warn.mockRestore()
  })

  it('offers a retry on these cards only, when nothing could be loaded', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const load = vi.spyOn(useRunStore(), 'loadEfforts').mockRejectedValueOnce(new Error('locked'))
    const { w } = await openWith(JOGS)
    await settled(w)
    expect(w.find('.calendar').exists()).toBe(true)
    expect(w.text().match(/Could not load this graph/g)).toHaveLength(2)
    await button(w, 'Retry').trigger('click')
    await vi.waitFor(() => expect(lines(w)[2]).toBe('20 min · week of 14 Dec'))
    expect(load).toHaveBeenCalledTimes(2)
    warn.mockRestore()
  })
})

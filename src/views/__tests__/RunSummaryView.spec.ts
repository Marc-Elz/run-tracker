import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryRunRepository } from '@/lib/db/memoryRunRepository'
import type { RunRecord } from '@/lib/db/runRepository'
import { useRunStore } from '@/stores/run'
import { useTrainingStore } from '@/stores/training'
import { sessionColor } from '@/lib/trainingColors'
import { formatClock, formatClockSpan } from '@/lib/format'
import type { SessionStep } from '@/lib/training'
import type { TrackPoint } from '@/lib/geo'
import { summarizeTrack } from '@/lib/runStats'
import { paceUnit } from '@/lib/settings'
import type { RunStep, RunStepKind } from '@/lib/stepProgress'
import RunSummaryView from '../RunSummaryView.vue'

const nav = vi.hoisted(() => ({
  params: { id: 'r1' },
  replace: vi.fn<(to: unknown) => Promise<void>>(async () => {}),
  back: vi.fn<() => void>(),
}))
vi.mock('vue-router', () => ({
  useRoute: () => ({ params: nav.params }),
  useRouter: () => nav,
}))

const share = vi.hoisted(() => ({
  shareGpx: vi.fn<(fileName: string, xml: string) => Promise<void>>(async () => {}),
  shareFile: vi.fn<(name: string, text: string, type: string) => Promise<null>>(async () => null),
  copyText: vi.fn<(text: string) => Promise<void>>(async () => {}),
}))
vi.mock('@/lib/shareRun', () => share)

// MapLibre needs WebGL, which jsdom does not have; the map has its own checks in the browser
const RouteMap = {
  props: ['route', 'pauses', 'selected', 'lostSpot', 'stretches', 'part', 'step'],
  emits: ['select-pause', 'select-step'],
  template: `<div>
    <div class="map-stub" :data-pauses="(pauses ?? []).length" :data-selected="selected" :data-lost="lostSpot ? lostSpot.join(',') : ''" :data-part="part" :data-step="step" :data-stretches="(stretches ?? []).map((s) => s.kind).join(',')">{{ route.lines.length }}</div>
    <button class="dot-stub" @click="$emit('select-pause', 1)">dot</button>
    <button class="run-stub" @click="$emit('select-step', 1)">run</button>
    <button class="cooldown-stub" @click="$emit('select-step', 2)">cool-down</button>
    <button class="beside-stub" @click="$emit('select-step', null)">beside</button>
  </div>`,
}

const record: RunRecord = {
  id: 'r1',
  name: null,
  status: 'finished',
  startedAt: Date.UTC(2026, 9, 26, 7, 12),
  finishedAt: Date.UTC(2026, 9, 26, 7, 40),
  elapsedMs: 3000,
  segment: 0,
  segmentStartedAt: null,
  movingMs: 3000,
  distanceM: 33,
  sessionId: null,
  recordingLostAt: null,
}

const button = (wrapper: ReturnType<typeof mount>, label: string) =>
  wrapper.findAll('button').find((b) => b.text() === label)
const dialogButton = (wrapper: ReturnType<typeof mount>, label: string) =>
  wrapper
    .find('.dialog')
    .findAll('button')
    .find((b) => b.text() === label)

async function open(seed = true) {
  const repo = createMemoryRunRepository()
  if (seed) {
    await repo.createRun(record)
    for (let i = 0; i < 4; i++) {
      await repo.addPoint('r1', 0, {
        lat: 52 + i * 0.0001,
        lon: 4,
        timestamp: i * 2000,
        accuracy: 5,
      })
    }
  }
  useRunStore().useRepository(repo)
  const wrapper = mount(RunSummaryView, { global: { stubs: { RouteMap } } })
  await flushPromises()
  return { wrapper, repo }
}

describe('RunSummaryView', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    paceUnit.value = 'pace'
  })

  it('shows distance, time, moving time and average pace with the route', async () => {
    const { wrapper } = await open()
    const text = wrapper.text()
    expect(text).toContain('0.03') // km from the raw points
    expect(text).toContain('00:03') // elapsed
    expect(text).toContain('00:06') // moving
    expect(text).toMatch(/\d+:\d{2}/) // pace
    expect(wrapper.find('.map-stub').text()).toBe('1')
  })

  it('lists the splits, ending with the partial km', async () => {
    const { wrapper } = await open()
    const rows = wrapper.findAll('.split')
    expect(rows).toHaveLength(1)
    expect(rows[0]!.text()).toContain('0.03 km')
  })

  it('charts the pace per km of a run without steps, and none under two full km (#67)', async () => {
    expect((await open()).wrapper.find('.pace').exists()).toBe(false)
    const repo = createMemoryRunRepository()
    await repo.createRun(record)
    // 11 m every 3 s, 2.2 km in all
    for (let i = 0; i < 200; i++) {
      const lat = 52 + i * 0.0001
      await repo.addPoint('r1', 0, { lat, lon: 4, timestamp: i * 3000, accuracy: 5 })
    }
    useRunStore().useRepository(repo)
    const wrapper = mount(RunSummaryView, { global: { stubs: { RouteMap } } })
    await flushPromises()
    expect(wrapper.findAll('[aria-label="Pace per km"] .chart .mark')).toHaveLength(2)
    await wrapper.find('.stat--button').trigger('click')
    expect(wrapper.findAll('[aria-label="Speed per km"] .chart .mark')).toHaveLength(2)
  })

  describe('pace or speed (#218)', () => {
    const paceButtons = (wrapper: ReturnType<typeof mount>) => wrapper.findAll('.stat--button')
    const labels = (wrapper: ReturnType<typeof mount>) =>
      paceButtons(wrapper).map((b) => b.find('.stat__label').text())
    const values = (wrapper: ReturnType<typeof mount>) =>
      paceButtons(wrapper).map((b) => b.find('.stat__value').text())
    const split = (wrapper: ReturnType<typeof mount>) => wrapper.find('.split__pace').text()

    it('starts in pace; a tap on either number switches both and the splits', async () => {
      const { wrapper } = await open()
      expect(labels(wrapper)).toEqual(['Avg pace (min/km)', 'Moving pace (min/km)'])
      // 33.4 m in 3 s elapsed and 6 s moving
      expect(values(wrapper)).toEqual(['1:30', '3:00'])
      expect(split(wrapper)).toBe('3:00 /km')

      await paceButtons(wrapper)[0]!.trigger('click')
      expect(labels(wrapper)).toEqual(['Avg speed (km/h)', 'Moving speed (km/h)'])
      expect(values(wrapper)).toEqual(['40.0', '20.0'])
      expect(split(wrapper)).toBe('20.0 km/h')
      expect(paceButtons(wrapper)[0]!.attributes('aria-label')).toBe(
        'Avg speed (km/h): 40.0. Show pace',
      )

      await paceButtons(wrapper)[1]!.trigger('click')
      expect(labels(wrapper)).toEqual(['Avg pace (min/km)', 'Moving pace (min/km)'])
      expect(split(wrapper)).toBe('3:00 /km')
    })

    it('keeps the choice for the next run opened, also a bike ride', async () => {
      const first = await open()
      await paceButtons(first.wrapper)[0]!.trigger('click')
      first.wrapper.unmount()
      const { wrapper } = await open()
      expect(labels(wrapper)[0]).toBe('Avg speed (km/h)')
      await wrapper.find('[aria-label="Cycling"]').trigger('click')
      await flushPromises()
      expect(labels(wrapper)[0]).toBe('Avg speed (km/h)')
      await paceButtons(wrapper)[0]!.trigger('click')
      expect(labels(wrapper)[0]).toBe('Avg pace (min/km)')
    })

    it('shows no speed for a run without distance', async () => {
      paceUnit.value = 'speed'
      const repo = createMemoryRunRepository()
      await repo.createRun({ ...record, distanceM: 0, movingMs: 0 })
      useRunStore().useRepository(repo)
      const wrapper = mount(RunSummaryView, { global: { stubs: { RouteMap } } })
      await flushPromises()
      expect(values(wrapper)).toEqual(['--.-', '--.-'])
    })
  })

  describe('activity (#258)', () => {
    const pressed = (wrapper: ReturnType<typeof mount>) =>
      wrapper
        .findAll('.marks__activity button')
        .filter((b) => b.attributes('aria-pressed') === 'true')
        .map((b) => b.attributes('aria-label'))

    it('starts as running, and a tap on cycling or running saves it', async () => {
      const { wrapper, repo } = await open()
      expect(pressed(wrapper)).toEqual(['Running'])
      await wrapper.find('[aria-label="Cycling"]').trigger('click')
      await flushPromises()
      expect(pressed(wrapper)).toEqual(['Cycling'])
      expect((await repo.getRun('r1'))?.activity).toBe('ride')
      await wrapper.find('[aria-label="Running"]').trigger('click')
      await flushPromises()
      expect(pressed(wrapper)).toEqual(['Running'])
      expect(await repo.getRun('r1')).not.toHaveProperty('activity')
    })

    it('keeps the old choice and says so when it cannot be saved', async () => {
      const { wrapper, repo } = await open()
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      repo.setActivity = async () => {
        throw new Error('disk full')
      }
      await wrapper.find('[aria-label="Cycling"]').trigger('click')
      await flushPromises()
      expect(pressed(wrapper)).toEqual(['Running'])
      expect(wrapper.text()).toContain('Could not change the activity.')
    })
  })

  describe('auto-pauses (#154)', () => {
    const pause = (position: number, startedAt: number, endedAt: number) => ({
      position,
      kind: 'auto' as const,
      startedAt,
      endedAt,
      startedElapsedMs: 0,
      lat: 52,
      lon: 4,
    })

    it('lists each auto-pause with its time and length, and the total', async () => {
      const repo = createMemoryRunRepository()
      await repo.importRun(
        record,
        [],
        [],
        [
          pause(0, Date.UTC(2026, 9, 26, 7, 20, 5), Date.UTC(2026, 9, 26, 7, 20, 30)),
          pause(1, Date.UTC(2026, 9, 26, 7, 31), Date.UTC(2026, 9, 26, 7, 32, 10)),
        ],
      )
      useRunStore().useRepository(repo)
      const wrapper = mount(RunSummaryView, { global: { stubs: { RouteMap } } })
      await flushPromises()
      const section = wrapper.get('[aria-label="Auto-pauses"]')
      expect(section.text()).toContain('2 · 01:35 not counted')
      const rows = section.findAll('button.pause')
      const clock = (t: number) =>
        new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
      expect(rows.map((r) => r.findAll('span').map((span) => span.text()))).toEqual([
        ['', `1 · ${clock(Date.UTC(2026, 9, 26, 7, 20, 5))}`, '00:25'],
        ['', `2 · ${clock(Date.UTC(2026, 9, 26, 7, 31))}`, '01:10'],
      ])
      expect(wrapper.get('.map-stub').attributes('data-pauses')).toBe('2')
    })

    it('shows a pause on the map from its row or its dot, and lets go on a second tap', async () => {
      const repo = createMemoryRunRepository()
      await repo.importRun(record, [], [], [pause(0, 1_000, 2_000), pause(1, 5_000, 9_000)])
      useRunStore().useRepository(repo)
      const wrapper = mount(RunSummaryView, { global: { stubs: { RouteMap } } })
      await flushPromises()
      const rows = () => wrapper.findAll('button.pause')
      await rows()[0]!.trigger('click')
      expect(rows()[0]!.attributes('aria-pressed')).toBe('true')
      expect(wrapper.get('.map-stub').attributes('data-selected')).toBe('0')
      await rows()[0]!.trigger('click')
      expect(rows()[0]!.attributes('aria-pressed')).toBe('false')
      // A tap on a dot selects its row
      await wrapper.get('.dot-stub').trigger('click')
      expect(rows()[1]!.attributes('aria-pressed')).toBe('true')
    })

    it('has no auto-pause section for a run without any', async () => {
      const { wrapper } = await open()
      expect(wrapper.find('[aria-label="Auto-pauses"]').exists()).toBe(false)
    })
  })

  describe('recording lost (#81)', () => {
    it('says when recording stopped and marks the spot on the map', async () => {
      const { repo, wrapper: plain } = await open()
      expect(plain.find('[role="note"]').exists()).toBe(false)
      expect(plain.find('.map-stub').attributes('data-lost')).toBe('')
      plain.unmount()

      await repo.updateRun({ ...record, recordingLostAt: 6000 })
      const wrapper = mount(RunSummaryView, { global: { stubs: { RouteMap } } })
      await flushPromises()
      expect(wrapper.find('[role="note"]').text()).toBe(
        `Recording stopped at ${formatClock(6000)}: the app was closed.`,
      )
      expect(wrapper.find('.map-stub').attributes('data-lost')).toBe(`4,${52 + 3 * 0.0001}`)
    })

    it('gives the gap when the run was resumed after it', async () => {
      const { repo } = await open()
      await repo.addPoint('r1', 1, { lat: 52.001, lon: 4, timestamp: 600_000, accuracy: 5 })
      await repo.updateRun({ ...record, segment: 1, recordingLostAt: 6000 })
      const wrapper = mount(RunSummaryView, { global: { stubs: { RouteMap } } })
      await flushPromises()
      expect(wrapper.find('[role="note"]').text()).toBe(
        `No recording from ${formatClock(6000)} to ${formatClock(600_000)}: the app was closed.`,
      )
    })

    it('adds seconds when the gap starts and ends in the same minute', async () => {
      const { repo } = await open()
      await repo.addPoint('r1', 1, { lat: 52.001, lon: 4, timestamp: 26_000, accuracy: 5 })
      await repo.updateRun({ ...record, segment: 1, recordingLostAt: 6000 })
      const wrapper = mount(RunSummaryView, { global: { stubs: { RouteMap } } })
      await flushPromises()
      const [from, to] = formatClockSpan(6000, 26_000)
      expect(from).toMatch(/:\d{2}:\d{2}$/)
      expect(wrapper.find('[role="note"]').text()).toBe(
        `No recording from ${from} to ${to}: the app was closed.`,
      )
    })
  })

  it('titles an unnamed run by its date and renames it from the editor', async () => {
    const { wrapper, repo } = await open()
    expect(wrapper.find('.title__name').text()).toContain('·')
    expect(wrapper.find('.title__when').exists()).toBe(false)

    await button(wrapper, 'Rename')!.trigger('click')
    expect(button(wrapper, 'Rename')).toBeUndefined()
    await wrapper.find('.rename__input').setValue('  Morning loop ')
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(wrapper.find('.rename').exists()).toBe(false)
    expect(wrapper.find('.title__name').text()).toBe('Morning loop')
    expect(wrapper.find('.title__when').text()).toContain('·')
    expect((await repo.getRun('r1'))?.name).toBe('Morning loop')
  })

  it('starts the editor on the current name and clears it when saved empty', async () => {
    const { wrapper, repo } = await open()
    await repo.renameRun('r1', 'Morning loop')
    await wrapper.unmount()
    const again = mount(RunSummaryView, { global: { stubs: { RouteMap } } })
    await flushPromises()
    expect(again.find('.title__name').text()).toBe('Morning loop')

    await button(again, 'Rename')!.trigger('click')
    expect((again.find('.rename__input').element as HTMLInputElement).value).toBe('Morning loop')
    await again.find('.rename__input').setValue('   ')
    await again.find('form').trigger('submit')
    await flushPromises()

    expect(again.find('.title__name').text()).toContain('·')
    expect((await repo.getRun('r1'))?.name).toBeNull()
  })

  it('cancels without saving', async () => {
    const { wrapper, repo } = await open()
    await button(wrapper, 'Rename')!.trigger('click')
    await wrapper.find('.rename__input').setValue('Nope')
    await button(wrapper, 'Cancel')!.trigger('click')
    expect(wrapper.find('.rename').exists()).toBe(false)
    expect((await repo.getRun('r1'))?.name).toBeNull()
  })

  it('keeps the editor open and the old name when saving fails', async () => {
    const { wrapper, repo } = await open()
    useRunStore().useRepository({
      ...repo,
      renameRun: vi.fn<() => Promise<never>>().mockRejectedValue(new Error('x')),
    })
    await button(wrapper, 'Rename')!.trigger('click')
    await wrapper.find('.rename__input').setValue('Morning loop')
    await wrapper.find('form').trigger('submit')
    await flushPromises()

    expect(wrapper.text()).toContain('Could not save the name')
    expect(wrapper.find('.rename').exists()).toBe(true)
    expect((await repo.getRun('r1'))?.name).toBeNull()
  })

  it('goes back in history, or to the Run tab right after Stop', async () => {
    window.history.replaceState({ back: '/history' }, '')
    const fromHistory = (await open()).wrapper
    await button(fromHistory, '‹ Back')!.trigger('click')
    expect(nav.back).toHaveBeenCalled()
    expect(nav.replace).not.toHaveBeenCalled()

    window.history.replaceState({}, '')
    const afterStop = (await open()).wrapper
    await button(afterStop, '‹ Back')!.trigger('click')
    expect(nav.replace).toHaveBeenCalledWith({ name: 'run' })
    expect(nav.back).toHaveBeenCalledOnce()
  })

  it('says so when the run does not exist', async () => {
    const { wrapper } = await open(false)
    expect(wrapper.text()).toContain('Run not found')
    await button(wrapper, 'Back to History')!.trigger('click')
    expect(nav.replace).toHaveBeenCalledWith({ name: 'history' })
  })

  it('offers a retry when the run cannot be loaded', async () => {
    const repo = createMemoryRunRepository()
    useRunStore().useRepository({
      ...repo,
      getRun: vi.fn<() => Promise<never>>().mockRejectedValue(new Error('x')),
    })
    const wrapper = mount(RunSummaryView, { global: { stubs: { RouteMap } } })
    await flushPromises()
    expect(wrapper.text()).toContain('Could not load the run')
    expect(button(wrapper, 'Retry')).toBeDefined()
  })

  it('exports the run as GPX, and says so when that fails', async () => {
    const { wrapper } = await open()
    await button(wrapper, 'Export GPX')!.trigger('click')
    await flushPromises()
    expect(share.shareGpx).toHaveBeenCalledOnce()
    const [fileName, xml] = share.shareGpx.mock.calls[0]!
    expect(fileName).toMatch(/^run-\d{4}-\d{2}-\d{2}-\d{4}\.gpx$/)
    expect(xml).toContain('<trkpt lat="52.0000000" lon="4.0000000">')
    expect(wrapper.text()).not.toContain('Could not export')

    share.shareGpx.mockRejectedValueOnce(new Error('disk full'))
    await button(wrapper, 'Export GPX')!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Could not export the run')
  })

  it('exports the summary of this run from its sheet (#302)', async () => {
    const { wrapper } = await open()
    await button(wrapper, 'Export summary')!.trigger('click')
    const sheet = wrapper.find('[aria-label="Export summary"]')
    expect(sheet.text()).toContain('1 run')
    await button(wrapper, 'Share')!.trigger('click')
    await flushPromises()
    const [name, text] = share.shareFile.mock.calls[0]!
    expect(name).toMatch(/^run-summary-2026-10-26-\d{6}\.csv$/)
    expect(text.trim().split('\n')).toHaveLength(2)
    await button(wrapper, 'Close')!.trigger('click')
    expect(wrapper.find('[aria-label="Export summary"]').exists()).toBe(false)
  })

  describe('parts of a session run (#152)', () => {
    // 11 m north every 2 s: warm-up to fix 10, run to fix 40, cool-down to fix 50, walk home to 59
    const fixes: TrackPoint[] = Array.from({ length: 60 }, (_, i) => ({
      lat: 52 + i * 0.0001,
      lon: 4,
      timestamp: record.startedAt + i * 2000,
      accuracy: 5,
    }))
    const bound = (i: number) => ({
      elapsedMs: i * 2000,
      distanceM: summarizeTrack([fixes.slice(0, i + 1)]).distanceM,
    })
    const runStep = (position: number, kind: RunStepKind, from: number, to: number): RunStep => ({
      position,
      kind,
      targetKind: 'none',
      targetValue: null,
      paceMin: null,
      paceMax: null,
      repetition: null,
      repetitions: null,
      startedElapsedMs: bound(from).elapsedMs,
      startedDistanceM: bound(from).distanceM,
      endedElapsedMs: bound(to).elapsedMs,
      endedDistanceM: bound(to).distanceM,
    })

    async function openSession(steps = true) {
      const repo = createMemoryRunRepository()
      await repo.createRun({ ...record, elapsedMs: 118_000 })
      for (const p of fixes) await repo.addPoint('r1', 0, p)
      if (steps) {
        await repo.saveStepChange('r1', null, [
          runStep(0, 'warmup', 0, 10),
          runStep(1, 'run', 10, 40),
          runStep(2, 'cooldown', 40, 50),
        ])
      }
      useRunStore().useRepository(repo)
      const wrapper = mount(RunSummaryView, { global: { stubs: { RouteMap } } })
      await flushPromises()
      return wrapper
    }
    const picker = (wrapper: ReturnType<typeof mount>) =>
      wrapper.find('[aria-label="Part of the run"]')
    const pick = (wrapper: ReturnType<typeof mount>, label: string) =>
      picker(wrapper)
        .findAll('button')
        .find((b) => b.text() === label)!
        .trigger('click')

    it('offers the parts, full record first, with the route coloured by part and a legend', async () => {
      const wrapper = await openSession()
      expect(
        picker(wrapper)
          .findAll('button')
          .map((b) => b.text()),
      ).toEqual(['Full', 'Session', 'Main work'])
      expect(picker(wrapper).find('[aria-pressed="true"]').text()).toBe('Full')
      expect(wrapper.find('.map-stub').attributes('data-stretches')).toBe('edge,run,edge,rest')
      expect(wrapper.find('.legend').text()).toBe('Warm-up/cool-downRunRest')
      expect(wrapper.text()).toContain('01:58') // the full record's time
    })

    it('shows the picked part in the stats, splits and map', async () => {
      const wrapper = await openSession()
      await pick(wrapper, 'Main work')
      expect(wrapper.find('.stats').text()).toContain('01:00') // fixes 10 to 40
      expect(wrapper.find('.stats').text()).toContain('0.33')
      expect(wrapper.find('.map-stub').attributes('data-part')).toBe('main')
      expect(wrapper.find('.splits').text()).toContain('0.33 km')
    })

    it('shows the picked part in km/h too (#218)', async () => {
      const wrapper = await openSession()
      await pick(wrapper, 'Main work')
      await wrapper.find('.stat--button').trigger('click')
      expect(wrapper.find('.stat--button').text()).toBe('20.0Avg speed (km/h)')
      expect(wrapper.find('.split__pace').text()).toBe('20.0 km/h')
    })

    it('exports the picked part, named after it; the full record as before', async () => {
      const wrapper = await openSession()
      await button(wrapper, 'Export GPX')!.trigger('click')
      await flushPromises()
      expect(share.shareGpx.mock.calls[0]![0]).toMatch(/^run-\d{4}-\d{2}-\d{2}-\d{4}\.gpx$/)

      await pick(wrapper, 'Session')
      const exportButton = wrapper.find('.actions button')
      expect(exportButton.text()).toMatch(/^Export GPX\s+Session$/)
      await exportButton.trigger('click')
      await flushPromises()
      const [fileName, xml] = share.shareGpx.mock.calls[1]!
      expect(fileName).toMatch(/-session\.gpx$/)
      expect(xml).toContain('(Session)</name>')
      expect(xml.match(/<trkpt /g)).toHaveLength(51)
    })

    it('charts the pace per step of the whole run, whatever part is picked (#67)', async () => {
      const wrapper = await openSession()
      const chart = wrapper.find('[aria-label="Pace per step"]')
      expect(chart.findAll('.chart .mark')).toHaveLength(3)
      await pick(wrapper, 'Main work')
      expect(chart.findAll('.chart .mark')).toHaveLength(3)
    })

    it('shares the picked step between the map and the pace chart (#282)', async () => {
      const wrapper = await openSession()
      const step = () => wrapper.find('.map-stub').attributes('data-step')
      const charted = () => wrapper.find('.pace__picked').text()
      expect(step()).toBeUndefined()

      await wrapper.find('.run-stub').trigger('click')
      expect(step()).toBe('1')
      expect(charted()).toContain('Run')
      await wrapper.find('.cooldown-stub').trigger('click')
      expect(step()).toBe('2')
      expect(charted()).toContain('Cool-down')
      await wrapper.find('.cooldown-stub').trigger('click') // again: let go
      expect(step()).toBeUndefined()

      await wrapper.find('.chart').trigger('click', { clientX: 40 })
      expect(step()).toBe('0')
      expect(charted()).toContain('Warm-up')
      await wrapper.find('.beside-stub').trigger('click')
      expect(step()).toBeUndefined()
    })

    it('names the picked step with its pace under the map (#282)', async () => {
      const wrapper = await openSession()
      const line = () => wrapper.find('.step-line').text()
      expect(line()).toBe('Tap a segment to see its pace')
      await wrapper.find('.run-stub').trigger('click')
      expect(line()).toBe('Run · 3:00 /km')
      await wrapper.find('.stat--button').trigger('click')
      expect(line()).toBe('Run · 20.0 km/h')
      await wrapper.find('.beside-stub').trigger('click')
      expect(line()).toBe('Tap a segment to see its pace')
    })

    it('shows no picker or legend for a run without steps', async () => {
      const wrapper = await openSession(false)
      expect(picker(wrapper).exists()).toBe(false)
      expect(wrapper.find('.legend').exists()).toBe(false)
      expect(wrapper.find('.step-line').exists()).toBe(false)
      expect(wrapper.find('.map-stub').attributes('data-stretches')).toBe('')
    })
  })

  it('asks before deleting, then deletes the run and goes to History', async () => {
    const { wrapper, repo } = await open()
    await button(wrapper, 'Delete')!.trigger('click')
    expect(wrapper.text()).toContain('Delete this run?')

    await dialogButton(wrapper, 'Keep')!.trigger('click')
    expect(wrapper.text()).not.toContain('Delete this run?')
    expect(await repo.getRun('r1')).not.toBeNull()

    await button(wrapper, 'Delete')!.trigger('click')
    await dialogButton(wrapper, 'Delete')!.trigger('click')
    await flushPromises()
    expect(await repo.getRun('r1')).toBeNull()
    expect(await repo.loadPoints('r1')).toEqual([])
    expect(nav.replace).toHaveBeenCalledWith({ name: 'history' })
  })

  it('keeps the dialog open and says so when deleting fails', async () => {
    const { wrapper, repo } = await open()
    useRunStore().useRepository({
      ...repo,
      deleteRun: vi.fn<() => Promise<never>>().mockRejectedValue(new Error('x')),
    })
    await button(wrapper, 'Delete')!.trigger('click')
    await dialogButton(wrapper, 'Delete')!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Could not delete the run')
    expect(nav.replace).not.toHaveBeenCalled()
  })

  describe('session link (#102)', () => {
    const planStep = (sessionId: string): SessionStep => ({
      id: 'st1',
      sessionId,
      position: 0,
      kind: 'run',
      targetKind: 'duration',
      targetValue: 5,
      paceMin: null,
      paceMax: null,
      repetitions: null,
      span: null,
    })

    /** A program with one session of 5 s (the seeded run took 3 s), and one rest day */
    async function plan() {
      const training = useTrainingStore()
      const programId = await training.createProgram({
        name: 'Beginner',
        goal: null,
        weeks: 2,
        startDate: null,
      })
      const easy = await training.saveSession(programId, {
        week: 1,
        type: 'easy',
        title: 'Easy 5 s',
        notes: null,
      })
      await training.saveSession(programId, { week: 1, type: 'rest', title: 'Rest', notes: null })
      await training.replaceSteps(easy, [planStep(easy)])
      return { easy }
    }

    it('offers no link when there is no training program', async () => {
      const { wrapper } = await open()
      expect(wrapper.find('.session').exists()).toBe(false)
    })

    it('links a free run to a session and shows planned vs. done', async () => {
      const { easy } = await plan()
      const { wrapper, repo } = await open()
      await button(wrapper, 'Link to a session')!.trigger('click')
      await flushPromises()
      const choices = wrapper.findAll('.choice')
      // The rest day is not offered
      expect(choices).toHaveLength(1)
      await choices[0]!.trigger('click')
      await flushPromises()

      expect((await repo.getRun('r1'))?.sessionId).toBe(easy)
      expect(wrapper.find('.dialog').exists()).toBe(false)
      expect(wrapper.find('.session__name').text()).toContain('Easy 5 s')
      expect(wrapper.find('.plan__row').text()).toContain('00:03')
      expect(wrapper.find('.plan__row').text()).toContain('planned 00:05')
    })

    it('names a session without a title from its steps, in the picker and once linked (#143)', async () => {
      const { easy } = await plan()
      const training = useTrainingStore()
      const session = (await training.getSession(easy))!
      await training.saveSession(session.programId, { ...session, title: '' }, easy)
      const { wrapper } = await open()
      await button(wrapper, 'Link to a session')!.trigger('click')
      await flushPromises()
      expect(wrapper.find('.choice__title').text()).toBe('Run 0:05')
      await wrapper.find('.choice').trigger('click')
      await flushPromises()
      expect(wrapper.find('.session__name').text()).toContain('Run 0:05')
    })

    it("shows the session's colour as in History, and follows the link (#181)", async () => {
      await plan()
      const { wrapper } = await open()
      expect(wrapper.find('.session__stripe').exists()).toBe(false)
      await button(wrapper, 'Link to a session')!.trigger('click')
      await flushPromises()
      await wrapper.find('.choice').trigger('click')
      await flushPromises()
      // The first program is blue; its rest day takes no colour, so this is its only session
      const stripe = wrapper.find<HTMLElement>('.session__stripe').element
      const expected = document.createElement('span')
      expected.style.background = sessionColor(0, 0, 1)
      expect(stripe.style.background).toBe(expected.style.background)

      await button(wrapper, 'Unlink from session')!.trigger('click')
      await flushPromises()
      expect(wrapper.find('.session__stripe').exists()).toBe(false)
    })

    it('still shows the session when its colour cannot be read (#181)', async () => {
      const { easy } = await plan()
      const { wrapper, repo } = await open()
      await repo.setRunSession('r1', easy)
      await wrapper.unmount()
      vi.spyOn(useTrainingStore(), 'listAllSessions').mockRejectedValue(new Error('x'))
      const again = mount(RunSummaryView, { global: { stubs: { RouteMap } } })
      await flushPromises()
      expect(again.find('.session__name').text()).toContain('Easy 5 s')
      expect(again.find('.session__stripe').exists()).toBe(false)
    })

    it('unlinks a run from its session', async () => {
      const { easy } = await plan()
      const { wrapper, repo } = await open()
      await repo.setRunSession('r1', easy)
      await wrapper.unmount()
      const again = mount(RunSummaryView, { global: { stubs: { RouteMap } } })
      await flushPromises()
      expect(again.find('.session__name').text()).toContain('Easy 5 s')

      await button(again, 'Unlink from session')!.trigger('click')
      await flushPromises()
      expect((await repo.getRun('r1'))?.sessionId).toBeNull()
      expect(button(again, 'Link to a session')).toBeDefined()
    })

    /** The summary of r1, linked to the session and run with its one 5 s run step as given */
    async function ranStep(seconds: number, metres: number) {
      const { easy } = await plan()
      const { wrapper, repo } = await open()
      await repo.setRunSession('r1', easy)
      await repo.saveStepChange('r1', null, [
        {
          position: 0,
          kind: 'run',
          targetKind: 'duration',
          targetValue: 5,
          paceMin: null,
          paceMax: null,
          repetition: null,
          repetitions: null,
          startedElapsedMs: 0,
          startedDistanceM: 0,
          endedElapsedMs: seconds * 1000,
          endedDistanceM: metres,
        },
      ])
      await wrapper.unmount()
      const again = mount(RunSummaryView, { global: { stubs: { RouteMap } } })
      await flushPromises()
      return again
    }

    it('marks a run whose run steps were walked or cut short as off plan (#134)', async () => {
      // 3 s of a 5 s step is cut short by 40%
      const wrapper = await ranStep(3, 10)
      expect(wrapper.find('.off-plan').text()).toContain('1 of 1 run steps')
      expect(wrapper.find('.off-plan').text()).toContain('Still counts as done')
      expect(button(wrapper, 'Unlink from session')).toBeDefined()
    })

    it('shows no off-plan mark for run steps run in full at running pace (#134)', async () => {
      // 5 s over 10 m is 8:20 min/km, faster than walking pace
      const wrapper = await ranStep(5, 10)
      expect(wrapper.find('.session__name').exists()).toBe(true)
      expect(wrapper.find('.off-plan').exists()).toBe(false)
    })

    it('shows no off-plan mark for a run linked afterwards, without recorded steps (#134)', async () => {
      await plan()
      const { wrapper } = await open()
      await button(wrapper, 'Link to a session')!.trigger('click')
      await flushPromises()
      await wrapper.find('.choice').trigger('click')
      await flushPromises()
      expect(wrapper.find('.plan__row').exists()).toBe(true)
      expect(wrapper.find('.off-plan').exists()).toBe(false)
    })

    it('says so when the session has no planned total', async () => {
      const { easy } = await plan()
      await useTrainingStore().replaceSteps(easy, [])
      const { wrapper, repo } = await open()
      await repo.setRunSession('r1', easy)
      await wrapper.unmount()
      const again = mount(RunSummaryView, { global: { stubs: { RouteMap } } })
      await flushPromises()
      expect(again.text()).toContain('no planned total')
    })
  })

  describe('test run (#249)', () => {
    it('puts the tag next to the date, also when the run has a name', async () => {
      const { wrapper, repo } = await open()
      await repo.setTestRun('r1', true)
      const unnamed = mount(RunSummaryView, { global: { stubs: { RouteMap } } })
      await flushPromises()
      expect(unnamed.find('.title__line .test-tag').exists()).toBe(true)
      await repo.renameRun('r1', 'Evening loop')
      const named = mount(RunSummaryView, { global: { stubs: { RouteMap } } })
      await flushPromises()
      expect(named.find('.title__when .test-tag').exists()).toBe(true)
      expect(named.findAll('.test-tag')).toHaveLength(1)
      wrapper.unmount()
    })

    it('marks and unmarks the run', async () => {
      const { wrapper, repo } = await open()
      expect(wrapper.find('.test-tag').exists()).toBe(false)
      await wrapper.get('[aria-label="Test run"]').trigger('click')
      await flushPromises()
      expect((await repo.getRun('r1'))?.test).toBe(true)
      expect(wrapper.find('.title .test-tag').exists()).toBe(true)
      expect(wrapper.get('[aria-label="Test run"]').attributes('aria-pressed')).toBe('true')

      await wrapper.get('[aria-label="Test run"]').trigger('click')
      await flushPromises()
      expect(await repo.getRun('r1')).not.toHaveProperty('test')
      expect(wrapper.find('.test-tag').exists()).toBe(false)
    })

    it('says so when the mark cannot be saved, and changes nothing', async () => {
      const { wrapper, repo } = await open()
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      vi.spyOn(repo, 'setTestRun').mockRejectedValue(new Error('disk full'))
      await wrapper.get('[aria-label="Test run"]').trigger('click')
      await flushPromises()
      expect(wrapper.get('[role="alert"]').text()).toContain('Could not change the test run mark')
      expect(wrapper.find('.test-tag').exists()).toBe(false)
      expect(wrapper.get('[aria-label="Test run"]').attributes('disabled')).toBeUndefined()
    })
  })
})

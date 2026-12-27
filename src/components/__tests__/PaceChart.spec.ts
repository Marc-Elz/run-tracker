import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { paceUnit } from '@/lib/settings'
import type { PaceChartData, PaceMark } from '@/lib/stepPace'
import PaceChart from '../PaceChart.vue'

const mark = (id: number, over: Partial<PaceMark> = {}): PaceMark => ({
  id,
  name: `Run ${id}`,
  label: String(id),
  paceSecPerKm: 390,
  target: { fast: 375, slow: 405 },
  tooSlow: false,
  other: false,
  ...over,
})
const warmup = mark(0, { name: 'Warm-up', label: '', paceSecPerKm: 660, target: null, other: true })
const runs = [mark(1), mark(2), mark(3, { paceSecPerKm: 492, tooSlow: true })]
const session: PaceChartData = { per: 'step', marks: runs, allSteps: [warmup, ...runs] }

const show = (chart: PaceChartData) => {
  const wrapper = mount(PaceChart, { props: { chart } })
  const button = (text: string) => wrapper.findAll('button').find((b) => b.text() === text)!
  // Unmeasured, the graph is 312 wide with about 35 for the values
  const tap = (i: number, count: number) =>
    wrapper.find('.chart').trigger('click', { clientX: 35 + (277 / count) * (i + 0.5) })
  return { wrapper, button, tap, picked: () => wrapper.find('.pace__picked').text() }
}
/** Height of each mark on the screen: lower is faster */
const heights = (wrapper: ReturnType<typeof mount>) =>
  wrapper
    .findAll('.chart .mark')
    .map((m) => Number(m.attributes('transform')!.match(/ (\S+)\)/)![1]))

describe('PaceChart (#67)', () => {
  afterEach(() => {
    paceUnit.value = 'pace'
  })

  it('opens on the run steps with the last one picked and the targets marked', () => {
    const { wrapper, picked } = show(session)
    expect(wrapper.findAll('.chart .mark')).toHaveLength(3)
    expect(wrapper.findAll('.chart .target')).toHaveLength(3)
    expect(picked()).toContain('Run 3 · 8:12 /km')
    expect(picked()).toContain('Target 6:15–6:45 · too slow')
    const [first, , last] = heights(wrapper)
    expect(first).toBeLessThan(last!)
  })

  it('gives a too slow step its own shape, and names it in the legend', () => {
    const { wrapper } = show(session)
    expect(wrapper.findAll('.chart .mark path')).toHaveLength(1)
    expect(wrapper.findAll('.chart .mark circle')).toHaveLength(2)
    expect(wrapper.find('.pace__legend').text()).toContain('Over 20% too slow')
    expect(wrapper.find('.pace__legend').text()).not.toContain('Other step')
  })

  it('picks a step by tap and tells a screen reader the same', async () => {
    const { wrapper, tap, picked } = show(session)
    await tap(0, 3)
    expect(picked()).toContain('Run 1 · 6:30 /km')
    expect(picked()).not.toContain('too slow')
    expect(wrapper.find('.chart').attributes('aria-valuetext')).toBe(
      'Run 1, 6:30 /km, Target 6:15–6:45',
    )
  })

  it('switches to all steps, keeping the pick where the view has it', async () => {
    const { wrapper, button, tap, picked } = show(session)
    await tap(1, 3)
    await button('All steps').trigger('click')
    expect(button('All steps').attributes('aria-pressed')).toBe('true')
    expect(wrapper.findAll('.chart .mark')).toHaveLength(4)
    expect(wrapper.findAll('.chart .join')).toHaveLength(0)
    expect(picked()).toContain('Run 2')
    await tap(0, 4)
    expect(picked()).toContain('Warm-up · 11:00 /km')
    expect(picked()).toContain('No target')
    await button('Run steps').trigger('click')
    expect(picked()).toContain('Run 3')
  })

  it('follows a step picked on the map, among all steps when it is no run step (#282)', async () => {
    const { wrapper, button, picked } = show(session)
    await wrapper.setProps({ modelValue: 1 })
    expect(picked()).toContain('Run 1')
    expect(button('Run steps').attributes('aria-pressed')).toBe('true')
    await wrapper.setProps({ modelValue: 0 })
    expect(button('All steps').attributes('aria-pressed')).toBe('true')
    expect(picked()).toContain('Warm-up')
    await button('Run steps').trigger('click')
    expect(wrapper.emitted('update:modelValue')).toEqual([[null]])
  })

  it('picks the last step too, which is shown before anything is picked (#285)', async () => {
    const { wrapper, tap } = show(session)
    await tap(2, 3)
    expect(wrapper.emitted('update:modelValue')).toEqual([[3]])
  })

  it('leaves a gap for a step without a pace', async () => {
    const { wrapper, tap, picked } = show({
      ...session,
      marks: [mark(1), mark(2, { paceSecPerKm: null }), mark(3)],
    })
    expect(wrapper.findAll('.chart .mark')).toHaveLength(2)
    expect(wrapper.findAll('.chart .join')).toHaveLength(0)
    await tap(1, 3)
    expect(picked()).toContain('Run 2 · no pace')
  })

  it('puts a mostly standing step at the bottom edge, with its real pace in words', () => {
    const { wrapper, picked } = show({
      ...session,
      marks: [mark(1), mark(2), mark(3, { paceSecPerKm: 2400 })],
    })
    expect(Math.max(...heights(wrapper))).toBe(150)
    expect(picked()).toContain('40:00 /km')
  })

  it('follows the choice for km/h (#218), faster still higher', async () => {
    const { wrapper, tap, picked } = show(session)
    await tap(2, 3)
    paceUnit.value = 'speed'
    await wrapper.vm.$nextTick()
    expect(wrapper.find('h2').text()).toBe('Speed per step')
    expect(wrapper.attributes('aria-label')).toBe('Speed per step')
    expect(picked()).toContain('Run 3 · 7.3 km/h')
    expect(picked()).toContain('Target 8.9–9.6 · too slow')
    expect(wrapper.findAll('.chart text').map((t) => t.text())).toEqual(
      expect.arrayContaining(['7.0', '9.5']),
    )
    expect(wrapper.findAll('.chart .mark path')).toHaveLength(1)
    const [first, , last] = heights(wrapper)
    expect(first).toBeLessThan(last!)
    const band = wrapper.find('.chart .target')
    expect(Number(band.attributes('height'))).toBeGreaterThan(2)
  })

  it('writes no value for 0 on a wide pace axis', () => {
    const marks = [mark(1, { paceSecPerKm: 270 }), mark(2, { paceSecPerKm: 2400 })]
    const { wrapper } = show({ ...session, marks })
    expect(wrapper.find('.chart').text()).not.toContain('--:--')
  })

  it('shows kilometres without switch, target or legend', () => {
    const kms = [mark(1, { name: 'Km 1', target: null }), mark(2, { name: 'Km 2', target: null })]
    const { wrapper, picked } = show({ per: 'km', marks: kms, allSteps: null })
    expect(wrapper.find('h2').text()).toBe('Pace per km')
    expect(picked()).toBe('Km 2 · 6:30 /km')
    expect(wrapper.findAll('button, .target, .pace__legend')).toHaveLength(0)
    expect(wrapper.findAll('.chart .join')).toHaveLength(1)
  })
})

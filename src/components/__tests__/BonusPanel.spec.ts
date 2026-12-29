import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import BonusPanel from '../BonusPanel.vue'

const show = (
  over: Partial<{ phase: 'add' | 'start'; waiting: number; canStart: boolean }> = {},
) => {
  const wrapper = mount(BonusPanel, {
    props: { phase: 'add', waiting: 0, canStart: true, ...over },
  })
  const button = (label: string) =>
    wrapper.findAll('button').find((b) => (b.attributes('aria-label') ?? b.text()) === label)
  return { wrapper, button, count: () => wrapper.find('.count__value').text() }
}

describe('BonusPanel (#285)', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('changes the number at once while rounds are run, and has nothing to take away at 0', async () => {
    const { wrapper, button, count } = show()
    expect(count()).toBe('0')
    expect(button('One less')!.attributes('disabled')).toBeDefined()
    await button('One more')!.trigger('click')
    expect(wrapper.emitted('change')).toEqual([[1]])
    await wrapper.setProps({ waiting: 1 })
    await button('One less')!.trigger('click')
    expect(wrapper.emitted('change')).toEqual([[1], [-1]])
    expect(button('Start bonus round')).toBeUndefined()
    await button('Done')!.trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('only chooses a number in the cool-down, until Start', async () => {
    const { wrapper, button, count } = show({ phase: 'start' })
    expect(count()).toBe('1')
    expect(button('One less')!.attributes('disabled')).toBeDefined()
    await button('One more')!.trigger('click')
    expect(count()).toBe('2')
    expect(wrapper.emitted('change')).toBeUndefined()
    await button('Start bonus round')!.trigger('click')
    expect(wrapper.emitted('start')).toEqual([[2]])
  })

  it('closes by itself 8 seconds after the last tap, and starts nothing', async () => {
    const { wrapper, button } = show({ phase: 'start' })
    vi.advanceTimersByTime(7000)
    await button('One more')!.trigger('click')
    vi.advanceTimersByTime(7900)
    expect(wrapper.emitted('close')).toBeUndefined()
    vi.advanceTimersByTime(200)
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(wrapper.emitted('start')).toBeUndefined()
  })

  it('takes no tap meant for Done when the cool-down begins under it', async () => {
    const { wrapper, button } = show()
    await wrapper.setProps({ phase: 'start' })
    expect(button('Start bonus round')!.attributes('disabled')).toBeDefined()
    vi.advanceTimersByTime(1000)
    await wrapper.vm.$nextTick()
    expect(button('Start bonus round')!.attributes('disabled')).toBeUndefined()
  })

  it('does not start while the run is paused', () => {
    const { wrapper, button } = show({ phase: 'start', canStart: false })
    expect(button('Start bonus round')!.attributes('disabled')).toBeDefined()
    expect(wrapper.text()).toContain('Resume the run to start')
  })
})

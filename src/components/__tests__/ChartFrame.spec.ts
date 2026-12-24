import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import ChartFrame from '../ChartFrame.vue'

// Without a measured width the graph is 312 wide: 30 for the values, so 10 places of 28.2 px
const place = (i: number) => 30 + 28.2 * (i + 0.5)

function frame() {
  const wrapper = mount(ChartFrame, {
    props: {
      count: 10,
      ticks: [0, 5, 10],
      labels: ['', 'Feb', ...Array<string>(8).fill('')],
      label: 'Distance',
      pickedText: 'one',
      modelValue: 9,
      'onUpdate:modelValue': (modelValue: number) => void wrapper.setProps({ modelValue }),
    },
  })
  // jsdom has no PointerEvent; the graph only reads what a MouseEvent has too
  const fire = async (type: string, clientX: number, clientY = 50, buttons = 1) => {
    wrapper.element.dispatchEvent(new MouseEvent(type, { clientX, clientY, buttons }))
    await nextTick()
  }
  return { fire, picked: () => wrapper.props('modelValue') }
}

describe('ChartFrame picking (#239)', () => {
  it('takes the place that is tapped, and the last one beyond the edge', async () => {
    const { fire, picked } = frame()
    await fire('click', place(3))
    expect(picked()).toBe(3)
    await fire('click', 5)
    expect(picked()).toBe(0)
    await fire('click', 400)
    expect(picked()).toBe(9)
  })

  it('follows a sideways drag', async () => {
    const { fire, picked } = frame()
    await fire('pointerdown', place(2))
    await fire('pointermove', place(4))
    expect(picked()).toBe(4)
    await fire('pointermove', place(6))
    expect(picked()).toBe(6)
  })

  it('leaves the pick alone while the page is scrolled, and for a mouse passing over', async () => {
    const { fire, picked } = frame()
    await fire('pointerdown', place(2), 50)
    await fire('pointermove', place(2) + 10, 90)
    expect(picked()).toBe(9)
    await fire('pointermove', place(4), 50, 0)
    expect(picked()).toBe(9)
  })
})

describe('ChartFrame values', () => {
  it('writes the grid values as asked and makes room for long ones (#266)', () => {
    const w = mount(ChartFrame, {
      props: {
        count: 2,
        ticks: [600, 360],
        formatTick: (s: number) => `${s / 60}:00`,
        labels: ['', ''],
        label: 'Pace',
        pickedText: '',
        modelValue: 0,
      },
    })
    const lines = w.findAll('.chart__grid')
    expect(w.findAll('text').map((t) => t.text())).toEqual(['10:00', '6:00'])
    // The first tick is at the bottom, so the faster pace is higher
    expect(Number(lines[0]!.attributes('y1'))).toBeGreaterThan(Number(lines[1]!.attributes('y1')))
    expect(Number(lines[0]!.attributes('x1'))).toBeGreaterThan(30)
  })
})

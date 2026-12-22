import { describe, expect, it } from 'vitest'
import { fitLabels, paceTicks, scale, ticksFromZero } from '../chart'

describe('ticksFromZero', () => {
  it.each([
    [3.2, [0, 1, 2, 3, 4]],
    [18.5, [0, 5, 10, 15, 20]],
    [20, [0, 5, 10, 15, 20]],
    [131, [0, 50, 100, 150]],
    [0.4, [0, 1]],
    [0, [0, 1]],
  ])('covers %s in round steps', (max, ticks) => {
    expect(ticksFromZero(max)).toEqual(ticks)
  })

  it('still covers a value above its largest step', () => {
    const ticks = ticksFromZero(9001)
    expect(ticks).toHaveLength(5)
    expect(ticks[4]).toBeGreaterThanOrEqual(9001)
  })
})

describe('paceTicks', () => {
  it.each([
    [380, 440, [450, 420, 390, 360]],
    [375, 492, [540, 480, 420, 360]],
    [390, 720, [720, 600, 480, 360]],
    [120, 1200, [1200, 900, 600, 300, 0]],
    [390, 390, [420, 390]],
  ])('covers %s to %s in round steps, slowest first', (fastest, slowest, ticks) => {
    expect(paceTicks(fastest, slowest)).toEqual(ticks)
  })
})

describe('scale', () => {
  it('maps a range onto another, also backwards, as up on a screen is less', () => {
    const y = scale([0, 20], [150, 10])
    expect([0, 10, 20].map(y)).toEqual([150, 80, 10])
  })
})

describe('fitLabels', () => {
  it('leaves out labels too close to the last one kept', () => {
    expect(fitLabels(['Jan', '', 'Feb', '', 'Mar'], 10, 30)).toEqual(['Jan', '', '', '', 'Mar'])
  })
})

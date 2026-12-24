import { describe, expect, it } from 'vitest'
import { fitLabels, linePieces, paceTicks, scale, speedTicks, ticksFromZero } from '../chart'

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

describe('paceTicks (#266)', () => {
  it.each([
    [355, 425, [450, 420, 390, 360, 330]],
    [350, 640, [660, 600, 540, 480, 420, 360, 300]],
    [360, 360, [390, 360]],
  ])('covers %s to %s s/km, slowest first', (fastest, slowest, ticks) => {
    expect(paceTicks(fastest, slowest)).toEqual(ticks)
  })

  it('stays readable with a very slow outlier', () => {
    const ticks = paceTicks(350, 3000)
    expect(ticks.length).toBeLessThanOrEqual(8)
    expect(ticks[0]).toBeGreaterThanOrEqual(3000)
    expect(ticks[ticks.length - 1]).toBeLessThanOrEqual(350)
  })
})

describe('speedTicks (#67)', () => {
  it.each([
    [8.8, 9.6, [8.5, 9, 9.5, 10]],
    [5.1, 9.5, [5, 6, 7, 8, 9, 10]],
    [3, 14, [2, 4, 6, 8, 10, 12, 14]],
    [9, 9, [9, 9.5]],
  ])('covers %s to %s km/h, slowest first', (slowest, fastest, ticks) => {
    expect(speedTicks(slowest, fastest)).toEqual(ticks)
  })
})

describe('linePieces (#266)', () => {
  it('breaks the line at missing values and keeps a lone point', () => {
    expect(linePieces([null, 5, 6, null, null, 7, null, 0, 1])).toEqual([[1, 2], [5], [7, 8]])
    expect(linePieces([null])).toEqual([])
  })
})

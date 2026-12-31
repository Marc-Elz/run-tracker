import { describe, expect, it } from 'vitest'
import { demoScaleFor } from '../demoScale'

describe('demoScaleFor', () => {
  it('stays 1 on a laptop-size or phone-width window', () => {
    expect(demoScaleFor(1280, 800)).toBe(1)
    expect(demoScaleFor(360, 740)).toBe(1)
    expect(demoScaleFor(1280, 600)).toBe(1)
  })

  it('fits 800 px of height on a tall window', () => {
    expect(demoScaleFor(1920, 950)).toBeCloseTo(1.1875)
    expect(demoScaleFor(2560, 1300)).toBeCloseTo(1.625)
  })

  it('stops at 2× on a very tall window', () => {
    expect(demoScaleFor(3840, 2000)).toBe(2)
  })

  it('keeps the scaled column within a narrow window', () => {
    // 1400 / 800 = 1.75 by height, but 412 × 1.75 = 721 > 600
    expect(demoScaleFor(600, 1400)).toBeCloseTo(600 / 412)
  })
})

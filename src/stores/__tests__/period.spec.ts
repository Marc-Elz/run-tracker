import { beforeEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { usePeriodStore } from '../period'
import { setRunPeriodDefault } from '@/lib/settings'

const m = (year: number, month: number) => year * 12 + month
const range = { from: m(2020, 3), to: m(2026, 11) }

describe('period store (#229)', () => {
  beforeEach(() => {
    setRunPeriodDefault('1y')
    setActivePinia(createPinia())
  })

  it('starts on the Settings default, clamped to each screen range', () => {
    const periods = usePeriodStore()
    expect(periods.periodFor(range)).toEqual({ from: m(2026, 0), to: m(2026, 11) })
    expect(periods.isDefault(range)).toBe(true)
    expect(periods.isAll(range)).toBe(false)
    const young = { from: m(2026, 9), to: m(2026, 11) }
    expect(periods.periodFor(young)).toEqual(young)
    expect(periods.isAll(young)).toBe(true)
  })

  it('keeps a chosen period for every screen until reset', () => {
    const periods = usePeriodStore()
    periods.choose({ from: m(2020, 3), to: m(2021, 2) })
    // The same store serves History and the heatmap
    expect(usePeriodStore().periodFor(range)).toEqual({ from: m(2020, 3), to: m(2021, 2) })
    expect(periods.isDefault(range)).toBe(false)
    periods.showAll(range)
    expect(periods.isAll(range)).toBe(true)
    periods.resetToDefault()
    expect(periods.isDefault(range)).toBe(true)
  })

  it('goes back to the default when the app starts again', () => {
    usePeriodStore().choose({ from: m(2020, 3), to: m(2021, 2) })
    setActivePinia(createPinia())
    expect(usePeriodStore().isDefault(range)).toBe(true)
  })

  it('applies a new Settings default at once, over a chosen period', async () => {
    const periods = usePeriodStore()
    periods.choose({ from: m(2020, 3), to: m(2021, 2) })
    setRunPeriodDefault('2y')
    await nextTick()
    expect(periods.periodFor(range)).toEqual({ from: m(2025, 0), to: m(2026, 11) })
  })
})

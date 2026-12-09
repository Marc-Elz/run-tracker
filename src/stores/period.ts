import { ref, watch } from 'vue'
import { defineStore } from 'pinia'
import { runPeriodDefault } from '@/lib/settings'
import {
  clampPeriod,
  defaultPeriod,
  samePeriod,
  type MonthRange,
  type Period,
} from '@/lib/runPeriod'

/**
 * The period the heatmap and History show (#229), shared by both screens. Kept in memory only:
 * it is back to the Settings default each time the app starts, so a narrowed period never hides
 * runs for long. Each screen passes the range of its own runs; the period is clamped to it.
 */
export const usePeriodStore = defineStore('period', () => {
  /** Picked on the slider; null means the Settings default */
  const chosen = ref<Period | null>(null)

  // A new default applies at once, also over a period picked before
  watch(runPeriodDefault, () => (chosen.value = null))

  const defaultFor = (range: MonthRange) => defaultPeriod(runPeriodDefault.value, range)

  /** The period a screen with these runs shows */
  const periodFor = (range: MonthRange): Period =>
    clampPeriod(chosen.value ?? defaultFor(range), range)

  const isDefault = (range: MonthRange) => samePeriod(periodFor(range), defaultFor(range))
  const isAll = (range: MonthRange) => samePeriod(periodFor(range), range)

  function choose(period: Period) {
    chosen.value = { ...period }
  }

  function resetToDefault() {
    chosen.value = null
  }

  function showAll(range: MonthRange) {
    chosen.value = { ...range }
  }

  return { chosen, periodFor, isDefault, isAll, choose, resetToDefault, showAll }
})

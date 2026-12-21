import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { NO_FILTER, toggled, type RunFilter } from '@/lib/trainingColors'
import type { SessionType } from '@/lib/training'
import type { TestRunMode } from '@/lib/testRuns'

/**
 * The program and session type filter of the heatmap and History (#209, #248), shared by both
 * screens. Kept in memory only, and cleared by the router when another tab opens, so a filter
 * left on never hides runs later. Test runs (#249) are hidden unless the filter says otherwise.
 */
export const useRunFilterStore = defineStore('runFilter', () => {
  const filter = ref<RunFilter>(NO_FILTER)
  const tests = ref<TestRunMode>('hide')
  /** How many programs and types are picked, and one more when test runs are not just hidden */
  const count = computed(
    () =>
      filter.value.programs.length + filter.value.types.length + (tests.value === 'hide' ? 0 : 1),
  )

  /** Null is "No program" */
  const hasProgram = (id: string | null) => filter.value.programs.includes(id)
  const hasType = (type: SessionType) => filter.value.types.includes(type)

  function toggleProgram(id: string | null) {
    filter.value = { ...filter.value, programs: toggled(filter.value.programs, id) }
  }

  function toggleType(type: SessionType) {
    filter.value = { ...filter.value, types: toggled(filter.value.types, type) }
  }

  function allPrograms() {
    filter.value = { ...filter.value, programs: [] }
  }

  function allTypes() {
    filter.value = { ...filter.value, types: [] }
  }

  function clear() {
    filter.value = NO_FILTER
    tests.value = 'hide'
  }

  return {
    filter,
    tests,
    count,
    hasProgram,
    hasType,
    toggleProgram,
    toggleType,
    allPrograms,
    allTypes,
    clear,
  }
})

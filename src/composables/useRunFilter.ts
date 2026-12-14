import { computed, ref, type Ref } from 'vue'
import { useRunFilterStore } from '@/stores/runFilter'
import { useTrainingStore } from '@/stores/training'
import type { RunRecord } from '@/lib/db/runRepository'
import type { ProgramSummary } from '@/lib/training'
import { filterOptions, filterRuns, runColors, type RunColor } from '@/lib/trainingColors'

/**
 * Applies the shared run filter (#248) to the runs a screen has in its period. Call `load` with
 * the screen's runs first: it reads the programs and sessions the filter needs. While those
 * can't be read, `colors` is null and every run is shown, also with a filter on.
 */
export function useRunFilter(periodIds: Ref<string[]>) {
  const training = useTrainingStore()
  const store = useRunFilterStore()

  const programs = ref<ProgramSummary[]>([])
  const colors = ref<Map<string, RunColor> | null>(null)

  async function load(runs: RunRecord[]) {
    try {
      const [all, sessions] = await Promise.all([
        training.listPrograms(),
        training.listAllSessions(),
      ])
      programs.value = all
      colors.value = runColors(runs, sessions, all)
    } catch (err) {
      console.warn('[db] could not load training colours', err)
      colors.value = null
    }
  }

  const filtered = computed(() => colors.value !== null && store.count > 0)
  const shownIds = computed(
    () =>
      new Set(
        colors.value ? filterRuns(periodIds.value, colors.value, store.filter) : periodIds.value,
      ),
  )
  /** What the filter sheet offers: the programs and types in the period */
  const options = computed(() =>
    colors.value ? filterOptions(periodIds.value, colors.value, programs.value) : null,
  )

  return { programs, colors, load, filtered, shownIds, options }
}

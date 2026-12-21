import { computed, ref, type Ref } from 'vue'
import { useRunFilterStore } from '@/stores/runFilter'
import { useTrainingStore } from '@/stores/training'
import type { RunRecord } from '@/lib/db/runRepository'
import type { ProgramSummary } from '@/lib/training'
import { keepByTestMode } from '@/lib/testRuns'
import { filterOptions, filterRuns, runColors, type RunColor } from '@/lib/trainingColors'

/**
 * Applies the shared run filter (#248) to the runs a screen has in its period. Call `load` with
 * the screen's runs first: it reads the programs and sessions the filter needs. While those
 * can't be read, `colors` is null and every run is shown, also with a filter on; only test runs
 * (#249) stay hidden, because that mark is on the run itself.
 */
export function useRunFilter(periodIds: Ref<string[]>) {
  const training = useTrainingStore()
  const store = useRunFilterStore()

  const programs = ref<ProgramSummary[]>([])
  const colors = ref<Map<string, RunColor> | null>(null)

  const testIds = ref<ReadonlySet<string>>(new Set())

  async function load(runs: RunRecord[]) {
    testIds.value = new Set(runs.filter((r) => r.test).map((r) => r.id))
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

  /** Which of these runs count at all, by what the filter does with test runs */
  const keepTests = (ids: readonly string[]) =>
    keepByTestMode(ids, testIds.value, colors.value ? store.tests : 'hide')
  // The programs and types are offered and counted among these
  const candidates = computed(() => keepTests(periodIds.value))
  /** Test runs in the period, shown or not */
  const testCount = computed(() => periodIds.value.filter((id) => testIds.value.has(id)).length)
  /** The period has runs, but all of them are hidden test runs */
  const onlyHiddenTests = computed(
    () =>
      testCount.value > 0 &&
      testCount.value === periodIds.value.length &&
      candidates.value.length === 0,
  )

  const filtered = computed(() => colors.value !== null && store.count > 0)
  const shownIds = computed(
    () =>
      new Set(
        colors.value ? filterRuns(candidates.value, colors.value, store.filter) : candidates.value,
      ),
  )
  /** What the filter sheet offers: the programs and types in the period */
  const options = computed(() =>
    colors.value ? filterOptions(candidates.value, colors.value, programs.value) : null,
  )

  return {
    programs,
    colors,
    load,
    filtered,
    shownIds,
    options,
    keepTests,
    candidates,
    testCount,
    onlyHiddenTests,
  }
}

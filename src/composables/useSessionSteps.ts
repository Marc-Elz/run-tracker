import { computed, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useRunStore } from '@/stores/run'
import { useTrainingStore } from '@/stores/training'
import {
  advanceSteps,
  bonusPhase,
  expandSteps,
  nextStepByHand,
  startBonusRound,
  startedBonus,
  stepProgress,
  withBonusRounds,
  type StepTotals,
  type TimelineStep,
} from '@/lib/stepProgress'

/**
 * Moves a session's steps on from the run totals while a run of that session is going (#101).
 * The logic is in `stepProgress.ts`; this only wires it to the stores. `progress` is null for a
 * free run, while the steps load, and when they can't be read: the run goes on without a panel.
 */
export function useSessionSteps() {
  const run = useRunStore()
  const training = useTrainingStore()
  const { status, sessionId, runSteps, bonusRounds, elapsedMs, distanceM } = storeToRefs(run)
  /** The session's steps as planned; `timeline` adds the bonus rounds of this run (#285) */
  const scheduled = ref<TimelineStep[]>([])
  const timeline = computed(() =>
    withBonusRounds(scheduled.value, runSteps.value, bonusRounds.value),
  )

  // Null again when the link could not be stored: a free run after all, so no steps are written
  watch(
    sessionId,
    async (id) => {
      scheduled.value = []
      if (id === null) return
      try {
        const steps = await training.loadSteps(id)
        if (sessionId.value === id) scheduled.value = expandSteps(steps)
      } catch (err) {
        console.warn('[db] could not load the steps of this session', err)
      }
    },
    { immediate: true },
  )

  const totals = computed<StepTotals>(() => ({
    elapsedMs: elapsedMs.value,
    distanceM: distanceM.value,
  }))

  // Only while running: a pause stops the step. The first tick after loading (or after Resume
  // on a recovered run) catches up through every step already due.
  watch([status, totals, timeline], () => {
    if (status.value !== 'running') return
    const change = advanceSteps(timeline.value, runSteps.value, totals.value)
    if (change) run.applyStepChange(change)
  })

  /** Next step on a step without a target */
  function nextStep() {
    if (status.value !== 'running') return
    const change = nextStepByHand(timeline.value, runSteps.value, totals.value)
    if (change) run.applyStepChange(change)
  }

  const progress = computed(() =>
    status.value === 'running' || status.value === 'paused'
      ? stepProgress(timeline.value, runSteps.value, totals.value)
      : null,
  )

  /** Null when this run can't have bonus rounds; `waiting` counts the ones not started yet */
  const bonus = computed(() => {
    const phase = progress.value && bonusPhase(scheduled.value, runSteps.value, bonusRounds.value)
    if (!phase) return null
    return { phase, waiting: Math.max(0, bonusRounds.value - startedBonus(runSteps.value)) }
  })

  /** One bonus round more or less, while rounds are still being run; a started one stays */
  function changeBonus(by: 1 | -1) {
    if (bonus.value?.phase !== 'add' || bonus.value.waiting + by < 0) return
    run.setBonusRounds(startedBonus(runSteps.value) + bonus.value.waiting + by)
  }

  /** Starts `rounds` bonus rounds now, in the cool-down or after the session is done */
  function startBonus(rounds: number) {
    if (status.value !== 'running') return
    const before = startedBonus(runSteps.value)
    const change = startBonusRound(scheduled.value, runSteps.value, totals.value)
    if (!change) return
    run.applyStepChange(change)
    run.setBonusRounds(before + rounds)
  }

  return { progress, nextStep, timeline, bonus, changeBonus, startBonus }
}

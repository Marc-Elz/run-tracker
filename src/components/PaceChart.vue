<script setup lang="ts">
import { computed, ref } from 'vue'
import ChartFrame from '@/components/ChartFrame.vue'
import { paceTicks } from '@/lib/chart'
import { formatPace } from '@/lib/format'
import type { PaceChartData, PaceMark } from '@/lib/stepPace'
import { WALK_PACE_MAX } from '@/lib/walkPace'

/**
 * Pace per step of a session run, or per km of any other run (#67): a mark per step or km with its
 * target range behind it, and the picked one in words above. Faster is higher.
 */
const props = defineProps<{ chart: PaceChartData }>()

const showAll = ref(false)
const marks = computed(() => (showAll.value && props.chart.allSteps) || props.chart.marks)

/** Picked by id, so a step stays picked in the other view; the last mark until one is tapped */
const pickedId = ref<number | null>(null)
const picked = computed({
  get: () => {
    const index = marks.value.findIndex((m) => m.id === pickedId.value)
    return index === -1 ? marks.value.length - 1 : index
  },
  set: (index) => (pickedId.value = marks.value[index]!.id),
})
const mark = computed(() => marks.value[picked.value]!)

const paceText = computed(() =>
  mark.value.paceSecPerKm === null ? 'no pace' : `${formatPace(mark.value.paceSecPerKm)} /km`,
)
const targetText = computed(() => {
  if (props.chart.per === 'km') return ''
  const { target, tooSlow } = mark.value
  if (!target) return 'No target'
  const fast = formatPace(target.fast)
  const slow = formatPace(target.slow)
  return `Target ${fast === slow ? fast : `${fast}–${slow}`}${tooSlow ? ' · too slow' : ''}`
})
const pickedText = computed(() =>
  [mark.value.name, paceText.value, targetText.value].filter(Boolean).join(', '),
)

/** Slower than this (mostly standing) sits at the bottom edge, so it doesn't squash the rest */
const capped = (pace: number) => Math.min(pace, WALK_PACE_MAX)
const ticks = computed(() => {
  const values = marks.value
    .flatMap((m) => [m.paceSecPerKm, m.target?.fast ?? null, m.target?.slow ?? null])
    .filter((v) => v !== null)
    .map(capped)
  return paceTicks(Math.min(...values), Math.max(...values))
})

/** Neighbouring marks to join, so a drift shows; all steps together would only zigzag */
const joined = computed(() => {
  if (marks.value.some((m) => m.other)) return []
  const pairs: { at: number; from: number; to: number }[] = []
  marks.value.forEach((m, at) => {
    const next = marks.value[at + 1]
    if (m.paceSecPerKm === null || next === undefined || next.paceSecPerKm === null) return
    pairs.push({ at, from: capped(m.paceSecPerKm), to: capped(next.paceSecPerKm) })
  })
  return pairs
})

const shape = (m: PaceMark) => (m.tooSlow ? 'slow' : m.other ? 'other' : 'run')
const LEGEND = { run: 'Run', slow: 'Over 20% too slow', other: 'Other step' } as const
/** Only what the chart shows, as in the map's legend */
const legend = computed(() =>
  (['run', 'slow', 'other'] as const).filter((s) =>
    marks.value.some((m) => m.paceSecPerKm !== null && shape(m) === s),
  ),
)
const hasTarget = computed(() => marks.value.some((m) => m.target))

/** Dots shrink a little when a long session leaves them little room */
const radius = (step: number) => Math.min(5, Math.max(3.5, step / 2 - 1))
const TRIANGLE = 'M-6 -5H6L0 6Z'
</script>

<template>
  <section class="pace" :aria-label="`Pace per ${chart.per}`">
    <h2 class="pace__heading">Pace per {{ chart.per }}</h2>
    <div v-if="chart.allSteps" class="pace__switch" role="group" aria-label="Steps in the chart">
      <button class="pace__view" :aria-pressed="!showAll" @click="showAll = false">
        Run steps
      </button>
      <button class="pace__view" :aria-pressed="showAll" @click="showAll = true">All steps</button>
    </div>
    <p class="pace__picked">
      <b>{{ mark.name }} · {{ paceText }}</b>
      <span v-if="targetText">{{ targetText }}</span>
    </p>
    <ChartFrame
      v-model="picked"
      :count="marks.length"
      :ticks="ticks"
      :labels="marks.map((m) => m.label)"
      :label="`Pace per ${chart.per}`"
      :picked-text="pickedText"
      :format-tick="formatPace"
      :left="42"
      :label-gap="20"
    >
      <template #default="{ x, y, step }">
        <template v-for="(m, i) in marks" :key="m.id">
          <rect
            v-if="m.target"
            class="target"
            :x="x(i) - step / 2"
            :y="y(capped(m.target.fast)) - 1"
            :width="step"
            :height="y(capped(m.target.slow)) - y(capped(m.target.fast)) + 2"
          />
        </template>
        <line
          v-for="pair in joined"
          :key="pair.at"
          class="join"
          :x1="x(pair.at)"
          :y1="y(pair.from)"
          :x2="x(pair.at + 1)"
          :y2="y(pair.to)"
        />
        <template v-for="(m, i) in marks" :key="m.id">
          <g
            v-if="m.paceSecPerKm !== null"
            class="mark"
            :class="[`mark--${shape(m)}`, { 'mark--picked': i === picked }]"
            :transform="`translate(${x(i)} ${y(capped(m.paceSecPerKm))})`"
          >
            <path v-if="m.tooSlow" :d="TRIANGLE" />
            <circle v-else :r="radius(step)" />
          </g>
        </template>
      </template>
    </ChartFrame>
    <ul v-if="chart.per === 'step'" class="pace__legend" aria-label="Chart marks">
      <li v-for="s in legend" :key="s">
        <svg class="pace__sample" viewBox="-8 -8 16 16" aria-hidden="true">
          <g class="mark" :class="`mark--${s}`">
            <path v-if="s === 'slow'" :d="TRIANGLE" />
            <circle v-else r="5" />
          </g></svg
        >{{ LEGEND[s] }}
      </li>
      <li v-if="hasTarget">
        <svg class="pace__sample" viewBox="-8 -8 16 16" aria-hidden="true">
          <rect class="target" x="-8" y="-4" width="16" height="8" /></svg
        >Target
      </li>
    </ul>
  </section>
</template>

<style scoped>
.pace {
  padding: 0 1.5rem 1.5rem;
}

.pace__heading {
  margin: 0 0 0.5rem;
  color: #9aa5b1;
  font-size: 0.85rem;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

/* The same pill as the part picker (`RunPartPicker`) */
.pace__switch {
  display: flex;
  gap: 0.25rem;
  margin-bottom: 0.75rem;
  padding: 0.25rem;
  border: 1px solid #3b4652;
  border-radius: 999px;
  background: #1a2027;
}

.pace__view {
  flex: 1;
  min-height: 2.75rem;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: #9aa5b1;
  font-size: 1rem;
  font-weight: 600;
}

.pace__view[aria-pressed='true'] {
  background: #3b4652;
  color: #fff;
  font-weight: 700;
}

.pace__picked {
  margin: 0 0 0.75rem;
  color: #9aa5b1;
  font-variant-numeric: tabular-nums;
}

.pace__picked b {
  display: block;
  color: #f4f6f8;
  font-size: 1.1rem;
}

.target {
  fill: #4c9bff;
  fill-opacity: 0.3;
}

.join {
  stroke: #4c9bff;
  stroke-opacity: 0.6;
  stroke-width: 1.5;
}

.mark {
  stroke-width: 2;
}

.mark--run {
  fill: #4c9bff;
}

.mark--slow {
  fill: #ff7a1a;
}

/* Filled with the background, so the grid doesn't show through the ring */
.mark--other {
  fill: #101418;
  stroke: #9aa5b1;
}

.mark--picked {
  stroke: #fff;
}

.pace__legend {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 1rem;
  margin: 0.5rem 0 0;
  padding: 0;
  color: #9aa5b1;
  font-size: 0.85rem;
  list-style: none;
}

.pace__sample {
  width: 0.9rem;
  height: 0.9rem;
  margin-right: 0.35rem;
  vertical-align: -0.1rem;
}
</style>

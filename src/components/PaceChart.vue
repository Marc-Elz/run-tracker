<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import ChartFrame from '@/components/ChartFrame.vue'
import { linePieces, paceTicks, speedTicks } from '@/lib/chart'
import { formatPace, formatSpeed } from '@/lib/format'
import { paceUnit } from '@/lib/settings'
import type { PaceChartData, PaceMark } from '@/lib/stepPace'
import { WALK_PACE_MAX } from '@/lib/walkPace'

/**
 * Pace per step of a session run, or per km of any other run (#67): a mark per step or km with its
 * target range behind it, and the picked one in words above. Faster is higher, in min/km as well as km/h.
 */
const props = defineProps<{ chart: PaceChartData }>()

const showAll = ref(false)
const marks = computed(() => (showAll.value && props.chart.allSteps) || props.chart.marks)

/**
 * Picked by id, so a step stays picked in the other view; the last mark until one is tapped. The
 * run summary shares it with the map (#282).
 */
const pickedId = defineModel<number | null>({ default: null })
const picked = computed({
  get: () => {
    const index = marks.value.findIndex((m) => m.id === pickedId.value)
    return index === -1 ? marks.value.length - 1 : index
  },
  set: (index) => (pickedId.value = marks.value[index]!.id),
})
const mark = computed(() => marks.value[picked.value]!)

const has = (list: readonly PaceMark[], id: number | null) => list.some((m) => m.id === id)

/** A step picked on the map that is no run step only shows among all steps */
watch(pickedId, (id) => {
  if (!has(marks.value, id) && has(props.chart.allSteps ?? [], id)) showAll.value = true
})

/** Back to the run steps: let go of a step they don't have, so the map doesn't show another one */
function showRuns() {
  showAll.value = false
  if (!has(props.chart.marks, pickedId.value)) pickedId.value = null
}

/** Pace or km/h, as chosen on the numbers above (#218) */
const showSpeed = computed(() => paceUnit.value === 'speed')
const title = computed(() => `${showSpeed.value ? 'Speed' : 'Pace'} per ${props.chart.per}`)
const paceText = computed(() => {
  const pace = mark.value.paceSecPerKm
  if (pace === null) return showSpeed.value ? 'no speed' : 'no pace'
  return showSpeed.value ? `${formatSpeed(pace)} km/h` : `${formatPace(pace)} /km`
})
const targetText = computed(() => {
  if (props.chart.per === 'km') return ''
  const { target, tooSlow } = mark.value
  if (!target) return 'No target'
  // Low number first in both: the fast end as a pace, the slow end as a speed
  const [from, to] = showSpeed.value
    ? [formatSpeed(target.slow), formatSpeed(target.fast)]
    : [formatPace(target.fast), formatPace(target.slow)]
  return `Target ${from === to ? from : `${from}–${to}`}${tooSlow ? ' · too slow' : ''}`
})
const pickedText = computed(() =>
  [mark.value.name, paceText.value, targetText.value].filter(Boolean).join(', '),
)

/**
 * A pace on the axis, in the chosen unit. Slower than the slowest walk (mostly standing) is put at
 * that pace, so it doesn't squash the rest.
 */
const axisValue = (pace: number) => {
  const capped = Math.min(pace, WALK_PACE_MAX)
  return showSpeed.value ? 3600 / capped : capped
}
const ticks = computed(() => {
  const values = marks.value
    .flatMap((m) => [m.paceSecPerKm, m.target?.fast ?? null, m.target?.slow ?? null])
    .filter((v) => v !== null)
    .map(axisValue)
  const range = [Math.min(...values), Math.max(...values)] as const
  return showSpeed.value ? speedTicks(...range) : paceTicks(...range)
})
const formatTick = (value: number) => {
  if (showSpeed.value) return value.toFixed(ticks.value.every(Number.isInteger) ? 0 : 1)
  // A wide axis can start at 0, which is no pace
  return value === 0 ? '' : formatPace(value)
}

/** Neighbouring marks to join, so a drift shows; all steps together would only zigzag */
const lines = computed(() =>
  marks.value.some((m) => m.other)
    ? []
    : linePieces(marks.value.map((m) => m.paceSecPerKm)).filter((piece) => piece.length > 1),
)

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
  <section class="pace" :aria-label="title">
    <h2 class="pace__heading">{{ title }}</h2>
    <div v-if="chart.allSteps" class="pace__switch" role="group" aria-label="Steps in the chart">
      <button class="pace__view" :aria-pressed="!showAll" @click="showRuns()">Run steps</button>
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
      :label="title"
      :picked-text="pickedText"
      :format-tick="formatTick"
      :label-gap="20"
    >
      <template #default="{ x, y, step }">
        <template v-for="(m, i) in marks" :key="m.id">
          <rect
            v-if="m.target"
            class="target"
            :x="x(i) - step / 2"
            :y="y(axisValue(m.target.fast)) - 1"
            :width="step"
            :height="y(axisValue(m.target.slow)) - y(axisValue(m.target.fast)) + 2"
          />
        </template>
        <polyline
          v-for="piece in lines"
          :key="piece[0]"
          class="join"
          :points="piece.map((i) => `${x(i)},${y(axisValue(marks[i]!.paceSecPerKm!))}`).join(' ')"
        />
        <template v-for="(m, i) in marks" :key="m.id">
          <g
            v-if="m.paceSecPerKm !== null"
            class="mark"
            :class="[`mark--${shape(m)}`, { 'mark--picked': i === picked }]"
            :transform="`translate(${x(i)} ${y(axisValue(m.paceSecPerKm))})`"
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
  fill: none;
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

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import ChartFrame from '@/components/ChartFrame.vue'
import { linePieces, paceTicks } from '@/lib/chart'
import { formatPace } from '@/lib/format'
import { newestWith, type EffortBucket } from '@/lib/trends'
import { formatTrendBucket, noRunningText, trendAxisLabels } from '@/lib/trendsText'

/**
 * Pace while running per week or month (#266), with the pace of the whole runs as a quieter second
 * line. Faster is higher. At least one bucket must have a pace.
 */
const props = defineProps<{
  buckets: EffortBucket[]
  unit: 'week' | 'month'
  now: number
  /** A line under the graph, such as runs that could not be read */
  note?: string
}>()

const newest = () => newestWith(props.buckets, (b) => b.runningPace !== null)
const picked = ref(newest())
watch(
  () => props.buckets,
  () => (picked.value = newest()),
  { flush: 'sync' }, // before the next drawing, which must not look for a point that is gone
)

const bucket = computed(() => props.buckets[picked.value]!)
const when = computed(() => formatTrendBucket(bucket.value.start, props.unit, props.now))
const pickedText = computed(() => {
  const { runningPace, wholePace, count } = bucket.value
  return runningPace === null
    ? `${when.value}, ${noRunningText(count)}`
    : `${when.value}, running ${formatPace(runningPace)} per km, whole run ${formatPace(wholePace)} per km`
})
const keyPace = (pace: number | null) => (pace === null ? '–' : formatPace(pace))

const ticks = computed(() => {
  const paces = props.buckets.flatMap((b) => [b.runningPace, b.wholePace]).filter((p) => p !== null)
  return paceTicks(Math.min(...paces), Math.max(...paces))
})
const labels = computed(() =>
  trendAxisLabels(
    props.buckets.map((b) => b.start),
    props.unit,
  ),
)

/** The quiet line first, so the running line is drawn over it */
const lines = computed(() =>
  (['whole', 'running'] as const).map((kind) => {
    const paces = props.buckets.map((b) => (kind === 'running' ? b.runningPace : b.wholePace))
    return { kind, paces, pieces: linePieces(paces) }
  }),
)

/** Closer together than this, in px, only the picked dot and points without neighbours are drawn */
const DOT_ROOM = 8
const dotsOf = (piece: number[], step: number) =>
  step >= DOT_ROOM || piece.length === 1 ? piece : piece.filter((i) => i === picked.value)
const radius = (kind: 'whole' | 'running', i: number) =>
  (kind === 'running' ? 3.5 : 2) + (i === picked.value ? 1.5 : 0)
</script>

<template>
  <section class="card">
    <h2>Pace while running</h2>
    <p class="card__picked">
      <b>{{
        bucket.runningPace === null
          ? noRunningText(bucket.count)
          : `${formatPace(bucket.runningPace)} /km`
      }}</b>
      · {{ when }}
    </p>
    <p class="legend">
      <span
        ><i class="legend__line legend__line--running" />Running
        {{ keyPace(bucket.runningPace) }}</span
      >
      <span><i class="legend__line" />Whole run {{ keyPace(bucket.wholePace) }}</span>
    </p>
    <ChartFrame
      v-model="picked"
      :count="buckets.length"
      :ticks="ticks"
      :format-tick="formatPace"
      :labels="labels"
      label="Pace while running"
      :picked-text="pickedText"
    >
      <template #default="{ x, y, step }">
        <g v-for="{ kind, paces, pieces } in lines" :key="kind" :class="`pace pace--${kind}`">
          <template v-for="piece in pieces" :key="piece[0]">
            <polyline
              v-if="piece.length > 1"
              :points="piece.map((i) => `${x(i)},${y(paces[i]!)}`).join(' ')"
            />
            <circle
              v-for="i in dotsOf(piece, step)"
              :key="i"
              :class="{ 'dot--picked': i === picked }"
              :cx="x(i)"
              :cy="y(paces[i]!)"
              :r="radius(kind, i)"
            />
          </template>
        </g>
      </template>
    </ChartFrame>
    <p v-if="note" class="card__note">{{ note }}</p>
  </section>
</template>

<style scoped src="./trendCard.css"></style>
<style scoped>
.legend {
  display: flex;
  gap: 1.25rem;
  margin: 0 0 0.6rem;
  color: #9aa5b1;
  font-size: 0.85rem;
  font-variant-numeric: tabular-nums;
}

.legend__line {
  display: inline-block;
  width: 16px;
  margin-right: 6px;
  border-top: 1.5px solid #9aa5b1;
  vertical-align: middle;
}

.legend__line--running {
  border-top: 3px solid #4c9bff;
}

.pace polyline {
  fill: none;
  stroke-linejoin: round;
}

.pace--whole polyline {
  stroke: #7d8790;
  stroke-width: 1.5;
}

.pace--whole circle {
  fill: #9aa5b1;
}

.pace--running polyline {
  stroke: #4c9bff;
  stroke-width: 3;
}

.pace--running circle {
  fill: #4c9bff;
}

.pace--running .dot--picked {
  fill: #cfe5ff;
}
</style>

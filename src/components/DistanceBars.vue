<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import ChartFrame from '@/components/ChartFrame.vue'
import { ticksFromZero } from '@/lib/chart'
import { formatRunCount } from '@/lib/format'
import { monthLabel, monthOf } from '@/lib/runPeriod'
import { newestWithRuns, type Bucket } from '@/lib/trends'
import { formatTrendDay, formatTrendKm } from '@/lib/trendsText'

/** A bar per week or month (#239), and a line above them about the picked one */
const props = defineProps<{ buckets: Bucket[]; unit: 'week' | 'month'; now: number }>()

const picked = ref(newestWithRuns(props.buckets))
watch(
  () => props.buckets,
  (buckets) => (picked.value = newestWithRuns(buckets)),
  { flush: 'sync' }, // before the next drawing, which must not look for a bar that is gone
)

const bucket = computed(() => props.buckets[picked.value]!)
const when = computed(() =>
  props.unit === 'week'
    ? `week of ${formatTrendDay(bucket.value.start, props.now)}`
    : monthLabel(monthOf(bucket.value.start)),
)
const runsText = computed(() =>
  bucket.value.count === 0 ? 'no runs' : formatRunCount(bucket.value.count, bucket.value.count),
)

const ticks = computed(() =>
  ticksFromZero(Math.max(...props.buckets.map((b) => b.distanceM / 1000))),
)
/** The month where one begins and the year in January; by month only the half years, for room */
const labels = computed(() =>
  props.buckets.map(({ start }, i) => {
    const before = props.buckets[i - 1]
    const date = new Date(start)
    const month = date.getMonth()
    if (!before || new Date(before.start).getMonth() === month) return ''
    if (month === 0) return String(date.getFullYear())
    if (props.unit === 'month' && month !== 6) return ''
    return date.toLocaleDateString('en-GB', { month: 'short' })
  }),
)

/** Thin bars keep 1 px between them, wide ones 2 px */
const barWidth = (step: number) => Math.min(18, Math.max(2, step - (step > 4 ? 2 : 1)))
</script>

<template>
  <section class="card">
    <h2>Distance per {{ unit }}</h2>
    <p class="card__picked">
      <b>{{ formatTrendKm(bucket.distanceM) }}</b> · {{ runsText }} · {{ when }}
    </p>
    <ChartFrame
      v-model="picked"
      :count="buckets.length"
      :ticks="ticks"
      :labels="labels"
      :label="`Distance per ${unit}`"
      :picked-text="`${when}, ${formatTrendKm(bucket.distanceM)}, ${runsText}`"
    >
      <template #default="{ x, y, step, bottom }">
        <rect
          v-for="(b, i) in buckets"
          :key="b.start"
          class="bar"
          :class="{ 'bar--picked': i === picked }"
          :x="x(i) - barWidth(step) / 2"
          :y="y(b.distanceM / 1000)"
          :width="barWidth(step)"
          :height="bottom - y(b.distanceM / 1000)"
          rx="1.5"
        />
      </template>
    </ChartFrame>
  </section>
</template>

<style scoped src="./trendCard.css"></style>
<style scoped>
.bar {
  fill: #4c9bff;
}

.bar--picked {
  fill: #cfe5ff;
}
</style>

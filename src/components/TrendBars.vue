<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import ChartFrame from '@/components/ChartFrame.vue'
import { ticksFromZero } from '@/lib/chart'
import { newestWith } from '@/lib/trends'
import { formatTrendBucket, trendAxisLabels, type TrendBar } from '@/lib/trendsText'

/** A bar per week or month (#239, #266), and a line above them about the picked one */
const props = defineProps<{
  title: string
  bars: TrendBar[]
  unit: 'week' | 'month'
  now: number
  /** A line under the graph, such as runs that could not be read */
  note?: string
}>()

const newest = () => newestWith(props.bars, (b) => b.value > 0)
const picked = ref(newest())
watch(
  () => props.bars,
  () => (picked.value = newest()),
  { flush: 'sync' }, // before the next drawing, which must not look for a bar that is gone
)

const bar = computed(() => props.bars[picked.value]!)
const when = computed(() => formatTrendBucket(bar.value.start, props.unit, props.now))
const ticks = computed(() => ticksFromZero(Math.max(...props.bars.map((b) => b.value))))
const labels = computed(() =>
  trendAxisLabels(
    props.bars.map((b) => b.start),
    props.unit,
  ),
)

/** Thin bars keep 1 px between them, wide ones 2 px */
const barWidth = (step: number) => Math.min(18, Math.max(2, step - (step > 4 ? 2 : 1)))
</script>

<template>
  <section class="card">
    <h2>{{ title }}</h2>
    <p class="card__picked">
      <b>{{ bar.text }}</b
      ><template v-if="bar.detail"> · {{ bar.detail }}</template> · {{ when }}
    </p>
    <ChartFrame
      v-model="picked"
      :count="bars.length"
      :ticks="ticks"
      :labels="labels"
      :label="title"
      :picked-text="[when, bar.text, bar.detail].filter(Boolean).join(', ')"
    >
      <template #default="{ x, y, step, bottom }">
        <rect
          v-for="(b, i) in bars"
          :key="b.start"
          class="bar"
          :class="{ 'bar--picked': i === picked }"
          :x="x(i) - barWidth(step) / 2"
          :y="y(b.value)"
          :width="barWidth(step)"
          :height="bottom - y(b.value)"
          rx="1.5"
        />
      </template>
    </ChartFrame>
    <p v-if="note" class="card__note">{{ note }}</p>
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

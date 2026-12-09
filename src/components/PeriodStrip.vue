<script setup lang="ts">
import { computed } from 'vue'
import { monthLabel, moveHandle, periodLabel, type MonthRange, type Period } from '@/lib/runPeriod'

/**
 * The period of runs a screen shows (#229): a label, Default and All, and one track with two
 * handles. Two native range inputs lie on top of each other; only their thumbs take touches,
 * so either handle can be dragged, and each keeps the keyboard and screen-reader support of a
 * native slider. A handle pushed past the other stops there, so they never cross.
 */
const props = defineProps<{
  range: MonthRange
  period: Period
  isDefault: boolean
  isAll: boolean
}>()
const emit = defineEmits<{ change: [period: Period]; default: []; all: [] }>()

const label = computed(() => periodLabel(props.period))
// The filled part of the track, between the handles, as a share of its width
const span = computed(() => props.range.to - props.range.from)
const fill = computed(() => ({
  left: `${((props.period.from - props.range.from) / span.value) * 100}%`,
  right: `${((props.range.to - props.period.to) / span.value) * 100}%`,
}))

// Handles on the same month: only the top input can be grabbed, so the top one is the handle
// that has room to move (the start in the right half of the track, the end in the left half)
const startOnTop = computed(
  () =>
    props.period.from === props.period.to && props.period.from - props.range.from > span.value / 2,
)

function move(handle: 'from' | 'to', event: Event) {
  const input = event.target as HTMLInputElement
  const next = moveHandle(props.period, handle, Number(input.value))
  // Snap the input back when the handle hit the other one
  input.value = String(next[handle])
  emit('change', next)
}
</script>

<template>
  <section class="period" aria-label="Period">
    <div class="period__head">
      <span class="period__label" role="status">{{ label }}</span>
      <button v-if="!isDefault" class="period__btn" @click="emit('default')">Default</button>
      <button v-if="!isAll" class="period__btn" @click="emit('all')">All</button>
    </div>
    <div class="period__track">
      <span class="period__fill" :style="fill" />
      <input
        class="period__range"
        :class="{ 'period__range--top': startOnTop }"
        type="range"
        :min="range.from"
        :max="range.to"
        step="1"
        :value="period.from"
        aria-label="Period start"
        :aria-valuetext="monthLabel(period.from)"
        @input="move('from', $event)"
      />
      <input
        class="period__range"
        type="range"
        :min="range.from"
        :max="range.to"
        step="1"
        :value="period.to"
        aria-label="Period end"
        :aria-valuetext="monthLabel(period.to)"
        @input="move('to', $event)"
      />
    </div>
  </section>
</template>

<style scoped>
.period {
  padding: 0.5rem 1.25rem 0.25rem;
  background: #101418;
  color: #f4f6f8;
  font-family: system-ui, sans-serif;
}

.period__head {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  min-height: 2.75rem;
}

.period__label {
  flex: 1;
  min-width: 0;
  font-size: 1.05rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.period__btn {
  min-height: 2.75rem;
  padding: 0 0.9rem;
  border: 0;
  border-radius: 0.75rem;
  background: #2a2f36;
  color: #fff;
  font-size: 0.95rem;
}

/* Tall enough for a thumb; the visible track is the thin bar in the middle */
.period__track {
  position: relative;
  height: 2.75rem;
  margin: 0 0.5rem;
}

.period__track::before,
.period__fill {
  content: '';
  position: absolute;
  top: 50%;
  height: 0.375rem;
  border-radius: 0.2rem;
  transform: translateY(-50%);
}

.period__track::before {
  left: 0;
  right: 0;
  background: #2a2f36;
}

.period__fill {
  background: #2f7de1;
}

/* Both inputs cover the whole track; only the thumbs take touches */
.period__range--top {
  z-index: 1;
}

.period__range {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  background: none;
  pointer-events: none;
  appearance: none;
}

.period__range::-webkit-slider-runnable-track {
  height: 100%;
  background: none;
}

.period__range::-webkit-slider-thumb {
  width: 1.75rem;
  height: 1.75rem;
  margin-top: calc((2.75rem - 1.75rem) / 2);
  border: 3px solid #101418;
  border-radius: 50%;
  background: #f4f6f8;
  box-shadow: 0 0 0 2px #2f7de1;
  pointer-events: auto;
  appearance: none;
}

.period__range::-moz-range-thumb {
  width: 1.75rem;
  height: 1.75rem;
  border: 3px solid #101418;
  border-radius: 50%;
  background: #f4f6f8;
  pointer-events: auto;
}

.period__range:focus-visible::-webkit-slider-thumb {
  box-shadow: 0 0 0 4px #a9d1ff;
}
</style>

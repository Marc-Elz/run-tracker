<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { formatRunCount } from '@/lib/format'
import { dayLevel, newestWith, type Bucket } from '@/lib/trends'
import { formatTrendDay, formatTrendKm } from '@/lib/trendsText'

/**
 * A square per day (#239), a column per week from Monday down, brighter for more distance. It
 * scrolls sideways and opens at the newest week. The squares are smaller than a thumb, so a tap
 * takes the nearest one and the line above says which day that is.
 */
const props = defineProps<{
  /** Every day from a Monday on */
  days: Bucket[]
  /** The longest day of all runs, the brightest colour */
  longestM: number
  streak: number
  now: number
}>()

const SQUARE = 16
const STEP = SQUARE + 3
/** Room for the month names above the squares */
const HEAD = 20
const MIN_LABEL_GAP = 30

const picked = ref(newestWith(props.days, (d) => d.count > 0))
const scroller = ref<HTMLElement | null>(null)
const grid = ref<HTMLElement | null>(null)
const showNewest = () => {
  if (scroller.value) scroller.value.scrollLeft = scroller.value.scrollWidth
}
onMounted(showNewest)
watch(
  () => props.days,
  (days) => (picked.value = newestWith(days, (d) => d.count > 0)),
  { flush: 'sync' }, // before the next drawing, which must not look for a day that is gone
)
watch(() => props.days, showNewest, { flush: 'post' })

const day = computed(() => props.days[picked.value]!)
const dayText = computed(() => formatTrendDay(day.value.start, props.now, true))
const totalText = computed(() =>
  day.value.count === 0
    ? 'no runs'
    : `${formatTrendKm(day.value.distanceM)} · ${formatRunCount(day.value.count, day.value.count)}`,
)

/** A month's name above the week with its first day, the year added in January */
const months = computed(() => {
  const names: { left: number; text: string }[] = []
  let free = 0
  props.days.forEach(({ start }, i) => {
    const date = new Date(start)
    const left = Math.floor(i / 7) * STEP
    if (date.getDate() !== 1 || left < free) return
    const january = date.getMonth() === 0
    const name = date.toLocaleDateString('en-GB', { month: 'short' })
    names.push({ left, text: january ? `${name} ’${String(date.getFullYear()).slice(2)}` : name })
    free = left + MIN_LABEL_GAP + (january ? 16 : 0)
  })
  return names
})

function pick(index: number) {
  picked.value = Math.min(Math.max(index, 0), props.days.length - 1)
}

function pickAt(event: MouseEvent) {
  const box = grid.value!.getBoundingClientRect()
  const week = Math.floor((event.clientX - box.left) / STEP)
  const weekday = Math.floor((event.clientY - box.top - HEAD) / STEP)
  pick(week * 7 + Math.min(Math.max(weekday, 0), 6))
}
</script>

<template>
  <section class="card">
    <div class="head">
      <h2>Days with a run</h2>
      <span v-if="streak > 0" class="head__streak">{{ streak }}-week streak</span>
    </div>
    <p class="card__picked">
      <b>{{ dayText }}</b> · {{ totalText }}
    </p>
    <div class="calendar">
      <div class="calendar__weekdays" aria-hidden="true">
        <span v-for="(name, i) in ['Mon', '', 'Wed', '', 'Fri', '', 'Sun']" :key="i">{{
          name
        }}</span>
      </div>
      <div ref="scroller" class="calendar__scroller">
        <div
          ref="grid"
          class="calendar__grid"
          role="slider"
          tabindex="0"
          aria-label="Day"
          aria-valuemin="1"
          :aria-valuemax="days.length"
          :aria-valuenow="picked + 1"
          :aria-valuetext="`${dayText}, ${totalText}`"
          @click="pickAt"
          @keydown.up.prevent="pick(picked - 1)"
          @keydown.down.prevent="pick(picked + 1)"
          @keydown.left.prevent="pick(picked - 7)"
          @keydown.right.prevent="pick(picked + 7)"
        >
          <span
            v-for="m in months"
            :key="m.left"
            class="calendar__month"
            :style="{ left: `${m.left}px` }"
            >{{ m.text }}</span
          >
          <i
            v-for="(d, i) in days"
            :key="d.start"
            class="day"
            :class="[`day--${dayLevel(d.distanceM, longestM)}`, { 'day--picked': i === picked }]"
          />
        </div>
      </div>
    </div>
    <p class="key" aria-hidden="true">
      less <i v-for="n in 5" :key="n" class="day" :class="`day--${n - 1}`" /> more km
    </p>
  </section>
</template>

<style scoped src="./trendCard.css"></style>
<style scoped>
.head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.75rem;
}

.head__streak {
  flex: none;
  color: #a9d1ff;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.calendar {
  display: flex;
  gap: 0.5rem;
}

.calendar__weekdays {
  flex: none;
  padding-top: 20px;
  color: #9aa5b1;
  font-size: 12px;
  line-height: 16px;
}

.calendar__weekdays span {
  display: block;
  height: 19px;
}

.calendar__scroller {
  flex: 1;
  min-width: 0;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scrollbar-width: none;
}

.calendar__scroller::-webkit-scrollbar {
  display: none;
}

.calendar__grid {
  position: relative;
  display: grid;
  grid-auto-columns: 16px;
  grid-auto-flow: column;
  grid-template-rows: repeat(7, 16px);
  gap: 3px;
  width: max-content;
  padding: 20px 2px 2px 0;
}

.calendar__month {
  position: absolute;
  top: 0;
  color: #9aa5b1;
  font-size: 12px;
  line-height: 16px;
  white-space: nowrap;
}

.day {
  border-radius: 3px;
  background: #262d35;
}

.day--1 {
  background: #1e4a7a;
}

.day--2 {
  background: #2f7de1;
}

.day--3 {
  background: #6fb3ff;
}

.day--4 {
  background: #cfe5ff;
}

.day--picked {
  outline: 2px solid #fff;
}

.key {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  margin: 0.6rem 0 0;
  color: #9aa5b1;
  font-size: 12px;
}

.key .day {
  width: 12px;
  height: 12px;
}
</style>

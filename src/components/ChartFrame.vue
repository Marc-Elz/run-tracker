<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { fitLabels, scale } from '@/lib/chart'

/**
 * The parts every graph shares (#237, #239): grid lines, axis labels, and picking one of `count`
 * places along the bottom by tap, sideways drag or arrow keys. The marks go in the slot, which
 * gets the scales. Drawn at its real width, so text keeps its size when the phone is turned.
 */
const props = withDefaults(
  defineProps<{
    /** How many bars or points there are */
    count: number
    /** Values of the grid lines, from the bottom up */
    ticks: number[]
    /** One per place, '' for none; those that don't fit are left out */
    labels: string[]
    /** What the graph shows, for a screen reader */
    label: string
    /** The picked place in words, for a screen reader */
    pickedText: string
    /** How a grid line's value is written */
    formatTick?: (value: number) => string
    /** Room for those values, in px */
    left?: number
    /** Least distance between two labels, in px */
    labelGap?: number
  }>(),
  { formatTick: String, left: 30, labelGap: 38 },
)
const picked = defineModel<number>({ required: true })

const HEIGHT = 176
const TOP = 8
const BOTTOM = 150

const svg = ref<SVGSVGElement | null>(null)
/** Until it is measured: a 360 px phone without the screen's margins */
const width = ref(312)
let observer: ResizeObserver | undefined
onMounted(() => {
  // jsdom has no ResizeObserver
  if (typeof ResizeObserver === 'undefined') return
  observer = new ResizeObserver(([entry]) => {
    if (entry && entry.contentRect.width > 0) width.value = entry.contentRect.width
  })
  observer.observe(svg.value!)
})
onBeforeUnmount(() => observer?.disconnect())

const step = computed(() => (width.value - props.left) / props.count)
const x = (index: number) => props.left + step.value * (index + 0.5)
const y = computed(() =>
  scale([props.ticks[0]!, props.ticks[props.ticks.length - 1]!], [BOTTOM, TOP]),
)
const shownLabels = computed(() => fitLabels(props.labels, step.value, props.labelGap))

function pick(index: number) {
  picked.value = Math.min(Math.max(index, 0), props.count - 1)
}

function pickAt(event: MouseEvent) {
  const { left } = svg.value!.getBoundingClientRect()
  pick(Math.floor((event.clientX - left - props.left) / step.value))
}

/** Where a press began; picking waits until it moves clearly sideways, so scrolling the page
 *  with a finger on the graph leaves the pick alone */
let pressed: { x: number; y: number } | null = null
let dragging = false
const DRAG_PX = 8

function press(event: PointerEvent) {
  pressed = { x: event.clientX, y: event.clientY }
  dragging = false
}

function move(event: PointerEvent) {
  if (event.buttons === 0 || pressed === null) return
  const across = Math.abs(event.clientX - pressed.x)
  const down = Math.abs(event.clientY - pressed.y)
  if (!dragging && (across < DRAG_PX || across < down)) return
  dragging = true
  pickAt(event)
}
</script>

<template>
  <svg
    ref="svg"
    class="chart"
    :height="HEIGHT"
    role="slider"
    tabindex="0"
    :aria-label="label"
    aria-valuemin="1"
    :aria-valuemax="count"
    :aria-valuenow="picked + 1"
    :aria-valuetext="pickedText"
    @click="pickAt"
    @pointerdown="press"
    @pointermove="move"
    @keydown.left.prevent="pick(picked - 1)"
    @keydown.right.prevent="pick(picked + 1)"
  >
    <g v-for="tick in ticks" :key="tick">
      <line class="chart__grid" :x1="left" :x2="width" :y1="y(tick)" :y2="y(tick)" />
      <text :x="left - 6" :y="y(tick) + 4" text-anchor="end">{{ formatTick(tick) }}</text>
    </g>
    <line class="chart__cursor" :x1="x(picked)" :x2="x(picked)" :y1="TOP" :y2="BOTTOM" />
    <slot :x="x" :y="y" :step="step" :bottom="BOTTOM" />
    <template v-for="(text, i) in shownLabels" :key="i">
      <text v-if="text && x(i) < width - 14" :x="x(i)" :y="HEIGHT - 7" text-anchor="middle">
        {{ text }}
      </text>
    </template>
  </svg>
</template>

<style scoped>
.chart {
  display: block;
  width: 100%;
  touch-action: pan-y;
}

.chart text {
  fill: #9aa5b1;
  font-size: 12px;
}

.chart__grid {
  stroke: #2a323b;
}

.chart__cursor {
  stroke: #9aa5b1;
}
</style>

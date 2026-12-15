<script setup lang="ts">
import { computed } from 'vue'
import { shapeBlocks, shapeLabels, shapeText, type Shape } from '@/lib/runShape'

/**
 * When a run, or a session as planned, runs and walks (#230): blue is run, grey is walk, with the
 * minutes of the running blocks above the bar and those of the walking blocks below it.
 */
const props = defineProps<{
  shape: Shape
  /** Cells the full width stands for, so several bars share one time scale; its own by default */
  scale?: number
}>()

const blocks = computed(() => shapeBlocks(props.shape))
const labels = computed(() => shapeLabels(props.shape, props.scale))
const width = computed(() => `${(props.shape.length / (props.scale ?? props.shape.length)) * 100}%`)
</script>

<template>
  <span class="shape" role="img" :aria-label="shapeText(shape)" :style="{ width }">
    <span
      v-for="label in labels"
      :key="label.at"
      class="shape__minutes"
      :class="{ 'shape__minutes--run': label.run }"
      :style="{ left: `${label.at * 100}%` }"
      >{{ label.minutes }}</span
    >
    <span class="shape__bar">
      <span
        v-for="(block, i) in blocks"
        :key="i"
        class="shape__block"
        :class="{ 'shape__block--run': block.run }"
        :style="{ flexGrow: block.cells }"
      />
    </span>
  </span>
</template>

<style scoped>
.shape {
  position: relative;
  display: block;
  box-sizing: border-box;
  height: 3rem;
  padding: 0.875rem 0;
}

.shape__bar {
  display: flex;
  align-items: flex-end;
  height: 100%;
}

.shape__minutes {
  position: absolute;
  bottom: 0;
  color: #9aa5b1;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  line-height: 0.8rem;
  transform: translateX(-50%);
}

.shape__minutes--run {
  top: 0;
  bottom: auto;
  color: #a9d1ff;
  font-weight: 700;
}

/* Walking is lower as well as grey, so the two don't differ by colour alone */
.shape__block {
  flex-basis: 0;
  height: 45%;
  background: #6b7783;
}

.shape__block--run {
  height: 100%;
  background: #4c9bff;
}
</style>

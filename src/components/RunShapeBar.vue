<script setup lang="ts">
import { computed } from 'vue'
import { shapeBlocks, shapeText, type Shape } from '@/lib/runShape'

/** When a run, or a session as planned, runs and walks (#230): blue is run, grey is walk */
const props = defineProps<{
  shape: Shape
  /** Cells the full width stands for, so several bars share one time scale; its own by default */
  scale?: number
}>()

const blocks = computed(() => shapeBlocks(props.shape))
const width = computed(() => `${(props.shape.length / (props.scale ?? props.shape.length)) * 100}%`)
</script>

<template>
  <span class="shape" role="img" :aria-label="shapeText(shape)" :style="{ width }">
    <span
      v-for="(block, i) in blocks"
      :key="i"
      class="shape__block"
      :class="{ 'shape__block--run': block.run }"
      :style="{ flexGrow: block.cells }"
    />
  </span>
</template>

<style scoped>
.shape {
  display: flex;
  align-items: flex-end;
  height: 1.25rem;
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

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'

/**
 * Bonus rounds during a session run (#285). While rounds are still being run, − and + change the
 * number at once. In the cool-down and after "Session done" the number is only a choice: nothing
 * happens until Start, so closing the panel, also by itself, leaves the run as it was.
 */
const props = defineProps<{
  phase: 'add' | 'start'
  /** Bonus rounds asked for and not started yet */
  waiting: number
  /** False while the run is paused */
  canStart: boolean
}>()
const emit = defineEmits<{ change: [by: 1 | -1]; start: [rounds: number]; close: [] }>()

/** The panel closes by itself this long after the last tap */
const CLOSE_MS = 8000
/** Start appears where Done was when the cool-down begins; a tap meant for Done must not start it */
const ARM_MS = 1000

const choice = ref(1)
const armed = ref(true)
const starting = computed(() => props.phase === 'start')
const count = computed(() => (starting.value ? choice.value : props.waiting))
const least = computed(() => (starting.value ? 1 : 0))

let closing: ReturnType<typeof setTimeout> | undefined
let arming: ReturnType<typeof setTimeout> | undefined
function stayOpen() {
  clearTimeout(closing)
  closing = setTimeout(() => emit('close'), CLOSE_MS)
}
stayOpen()

watch(starting, () => {
  choice.value = 1
  armed.value = false
  clearTimeout(arming)
  arming = setTimeout(() => (armed.value = true), ARM_MS)
  stayOpen()
})
onBeforeUnmount(() => {
  clearTimeout(closing)
  clearTimeout(arming)
})

function change(by: 1 | -1) {
  stayOpen()
  if (starting.value) choice.value += by
  else emit('change', by)
}
</script>

<template>
  <div class="backdrop" @click.self="$emit('close')">
    <div class="panel" role="dialog" aria-modal="true" aria-label="Bonus rounds">
      <h2>Bonus rounds</h2>
      <div class="count">
        <button
          class="btn count__btn"
          aria-label="One less"
          :disabled="count <= least"
          @click="change(-1)"
        >
          −
        </button>
        <span class="count__value" role="status">{{ count }}</span>
        <button class="btn count__btn" aria-label="One more" @click="change(1)">+</button>
      </div>
      <template v-if="starting">
        <p v-if="!canStart" class="hint">Resume the run to start</p>
        <button
          class="btn btn--primary"
          :disabled="!canStart || !armed"
          @click="$emit('start', choice)"
        >
          Start bonus round
        </button>
      </template>
      <button v-else class="btn btn--primary" @click="$emit('close')">Done</button>
    </div>
  </div>
</template>

<style scoped>
/* The same backdrop and box as `ConfirmDialog` */
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1.5rem;
  background: rgb(0 0 0 / 0.65);
}

.panel {
  width: 100%;
  max-width: 24rem;
  box-sizing: border-box;
  padding: 1.25rem;
  border-radius: 1rem;
  background: #1a2027;
  color: #f4f6f8;
  font-family: system-ui, sans-serif;
  text-align: center;
}

h2 {
  margin: 0;
  font-size: 1.3rem;
}

.count {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 1.25rem 0;
}

.count__value {
  font-size: 3.5rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.btn {
  width: 100%;
  min-height: 4rem;
  border: 0;
  border-radius: 1rem;
  background: #3b4652;
  color: #fff;
  font-size: 1.2rem;
  font-weight: 700;
}

.count__btn {
  width: 5.5rem;
  min-height: 5.5rem;
  font-size: 2.5rem;
}

.btn--primary {
  background: #1f9d55;
}

.btn:disabled {
  opacity: 0.4;
}

.hint {
  margin: 0 0 0.75rem;
  color: #c3ccd5;
}
</style>

<script setup lang="ts">
import { RUN_PART_LABELS, type RunPartKind } from '@/lib/runParts'

/**
 * Which part of a session run the summary shows (#152): Full, Session, Main work. One part is
 * always picked; only the parts the run has are offered. Same look as the choice buttons in
 * Settings.
 */
defineProps<{ parts: RunPartKind[]; picked: RunPartKind }>()
const emit = defineEmits<{ pick: [part: RunPartKind] }>()
</script>

<template>
  <div class="parts" role="group" aria-label="Part of the run">
    <button
      v-for="part in parts"
      :key="part"
      class="part"
      :aria-pressed="part === picked"
      @click="emit('pick', part)"
    >
      {{ RUN_PART_LABELS[part] }}
    </button>
  </div>
</template>

<style scoped>
.parts {
  display: flex;
  gap: 0.5rem;
  padding: 0 1.5rem 1rem;
}

.part {
  flex: 1;
  min-height: 3.5rem;
  padding: 0 0.5rem;
  border: 0;
  border-radius: 1rem;
  background: #3b4652;
  color: #fff;
  font-size: 1.1rem;
  font-weight: 700;
}

.part[aria-pressed='true'] {
  background: #1f9d55;
}
</style>

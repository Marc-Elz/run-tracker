<script setup lang="ts">
import { RUN_PART_LABELS, type RunPartKind } from '@/lib/runParts'

/**
 * Which part of a session run the summary shows (#152): Full, Session, Main work. One part is
 * always picked; only the parts the run has are offered. A compact segmented control, so it
 * reads as a switch of view rather than three actions next to Export and Delete.
 */
defineProps<{ parts: RunPartKind[]; picked: RunPartKind }>()
const emit = defineEmits<{ pick: [part: RunPartKind] }>()
</script>

<template>
  <div class="parts">
    <div class="parts__track" role="group" aria-label="Part of the run">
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
  </div>
</template>

<style scoped>
.parts {
  padding: 0 1.5rem 1rem;
}

/* One pill: the picked segment is filled, the others sit on the dark track */
.parts__track {
  display: flex;
  gap: 0.25rem;
  padding: 0.25rem;
  border: 1px solid #3b4652;
  border-radius: 999px;
  background: #1a2027;
}

.part {
  flex: 1;
  /* 44 px: a comfortable touch target, lower than the action buttons */
  min-height: 2.75rem;
  padding: 0 0.5rem;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: #9aa5b1;
  font-size: 1rem;
  font-weight: 600;
}

.part[aria-pressed='true'] {
  background: #3b4652;
  color: #fff;
  font-weight: 700;
}
</style>

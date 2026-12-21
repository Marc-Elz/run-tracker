<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRunFilterStore } from '@/stores/runFilter'
import { SESSION_TYPE_LABELS, type ProgramSummary } from '@/lib/training'

/** The active run filter (#209): one chip per pick, or one summary line when folded */
const props = defineProps<{ programs: readonly ProgramSummary[] }>()
const store = useRunFilterStore()
const open = ref(true)

const programName = (id: string) => props.programs.find((p) => p.id === id)?.name ?? 'Program'

// Programs first; each chip removes only itself
const chips = computed(() => [
  ...store.filter.programs.map((id) => ({
    key: `p-${id ?? 'none'}`,
    label: id === null ? 'No program' : programName(id),
    remove: () => store.toggleProgram(id),
  })),
  ...store.filter.types.map((type) => ({
    key: `t-${type}`,
    label: SESSION_TYPE_LABELS[type],
    remove: () => store.toggleType(type),
  })),
  ...(store.tests === 'hide'
    ? []
    : [
        {
          key: 'tests',
          label: store.tests === 'only' ? 'Only test runs' : 'Include test runs',
          remove: () => {
            store.tests = 'hide'
          },
        },
      ]),
])
// The folded line names the picks only: the Filter button already counts them
const summary = computed(() => chips.value.map((c) => c.label).join(', '))
</script>

<template>
  <section class="chips" aria-label="Active filters">
    <template v-if="open">
      <div class="chips__list">
        <button
          v-for="c in chips"
          :key="c.key"
          class="chip"
          :aria-label="`Remove filter ${c.label}`"
          @click="c.remove()"
        >
          {{ c.label }}
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </button>
      </div>
      <button class="chips__fold" aria-label="Fold the filters" @click="open = false">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
      </button>
    </template>
    <button v-else class="chip chip--summary" aria-label="Show the filters" @click="open = true">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6" /></svg>
      <svg class="chip__funnel" viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 5h18l-7 8.5V19l-4 2v-7.5z" />
      </svg>
      <span class="chip__text">{{ summary }}</span>
    </button>
  </section>
</template>

<style scoped>
.chips {
  display: flex;
  align-items: flex-start;
  gap: 0.5rem;
  padding: 0.6rem 0.75rem 0;
  background: #101418;
}

.chip,
.chips__fold {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  min-height: 2.75rem;
  border: 0;
  border-radius: 1.4rem;
  color: #f4f6f8;
  font-size: 1rem;
  font-weight: 650;
}

.chip {
  padding: 0 0.6rem 0 1rem;
  background: #1d3a5f;
  box-shadow: inset 0 0 0 2px #2f7de1;
}

.chip svg,
.chips__fold svg {
  flex: none;
  width: 1.15rem;
  height: 1.15rem;
  fill: none;
  stroke: currentColor;
  stroke-width: 2.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.chips__list {
  display: flex;
  flex: 1;
  flex-wrap: wrap;
  gap: 0.5rem;
  min-width: 0;
}

.chips__fold {
  flex: none;
  justify-content: center;
  min-width: 2.75rem;
  background: #2a2f36;
  color: #c9d1d9;
}

.chip--summary {
  width: 100%;
  min-width: 0;
  padding: 0 1rem;
  text-align: left;
}

.chip__text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>

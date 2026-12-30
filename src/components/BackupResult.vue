<script setup lang="ts">
import { computed } from 'vue'
import { inFixOrder, problemAdvice, resultLines, type BackupResult } from '@/lib/backupResult'

/** How a backup or restore ended (#281): the counts, then everything that needs attention */
const props = defineProps<{ result: BackupResult }>()
const emit = defineEmits<{ close: [] }>()

const KIND = { run: 'Run', program: 'Program', session: 'Session' }
const problems = computed(() => inFixOrder(props.result.problems))
const lines = computed(() => resultLines(props.result))
</script>

<template>
  <div class="result">
    <div role="status">
      <p v-for="line in lines" :key="line" class="line">{{ line }}</p>
    </div>
    <ul v-if="problems.length > 0" class="problems">
      <li v-for="(problem, i) in problems" :key="i" class="problem">
        <p class="name">{{ KIND[problem.kind] }}: {{ problem.label }}</p>
        <p>{{ problem.reason }}</p>
        <p class="advice">{{ problemAdvice(problem, result.action) }}</p>
      </li>
    </ul>
    <button class="close" @click="emit('close')">Close</button>
  </div>
</template>

<style scoped>
.result {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

p {
  margin: 0;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.line {
  font-weight: 700;
  color: #4cc38a;
}

.problems {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.problem {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  padding: 0.75rem 1rem;
  border-radius: 0.75rem;
  background: #3a2a14;
}

.name {
  font-weight: 700;
}

.advice {
  color: #c5ced8;
}

.close {
  min-height: 3rem;
  border: 2px solid #3b4652;
  border-radius: 1rem;
  background: transparent;
  color: #c5ced8;
  font-size: 1rem;
  font-weight: 700;
}
</style>

<script setup lang="ts">
import { computed } from 'vue'
import { useRunFilterStore } from '@/stores/runFilter'

/** Opens the filter sheet, and says whether a filter is on (#209, shared with History in #248) */
const store = useRunFilterStore()
const text = computed(() => {
  if (store.count === 0) return 'All runs'
  return store.count === 1 ? '1 filter on' : `${store.count} filters on`
})
</script>

<template>
  <button class="tool" :class="{ 'tool--on': store.count > 0 }" aria-haspopup="dialog">
    <span class="tool__label">Filter</span>
    <span class="tool__value">{{ text }} ▾</span>
  </button>
</template>

<style scoped>
.tool {
  display: flex;
  flex: 1;
  flex-direction: column;
  justify-content: center;
  min-width: 0;
  min-height: 3.5rem;
  padding: 0 1rem;
  border: 0;
  border-radius: 1rem;
  background: #2a2f36;
  color: #f4f6f8;
  text-align: left;
}

.tool__label {
  font-size: 0.8rem;
  color: #9aa5b1;
}

.tool__value {
  overflow: hidden;
  font-size: 1.05rem;
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tool--on {
  background: #1d3a5f;
  box-shadow: inset 0 0 0 2px #2f7de1;
}

.tool--on .tool__label {
  color: #a9d1ff;
}
</style>

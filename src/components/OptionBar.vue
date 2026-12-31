<script setup lang="ts" generic="T extends string | number">
/** One choice out of a few, as a joined bar of buttons on one line */
defineProps<{
  label: string
  options: readonly { value: T; label: string }[]
  modelValue: T
}>()
defineEmits<{ 'update:modelValue': [value: T] }>()
</script>

<template>
  <div class="bar" role="group" :aria-label="label">
    <button
      v-for="option in options"
      :key="option.value"
      type="button"
      class="bar__btn"
      :aria-pressed="modelValue === option.value"
      @click="$emit('update:modelValue', option.value)"
    >
      {{ option.label }}
    </button>
  </div>
</template>

<style scoped>
/* Wraps only when a large font size leaves no room for one line */
.bar {
  display: flex;
  flex-wrap: wrap;
  gap: 2px;
  padding: 2px;
  border-radius: 0.875rem;
  background: #101418;
}

.bar__btn {
  flex: 1 1 auto;
  min-height: 2.75rem;
  padding: 0 0.4rem;
  border: 0;
  border-radius: 0.75rem;
  background: transparent;
  color: #c5ced8;
  font-size: 0.9rem;
  font-weight: 700;
  white-space: nowrap;
}

.bar__btn[aria-pressed='true'] {
  background: #1f9d55;
  color: #fff;
}
</style>

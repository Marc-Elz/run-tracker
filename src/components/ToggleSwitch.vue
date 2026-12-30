<script setup lang="ts">
/** An on/off setting that sits beside its title */
defineProps<{ label: string; modelValue: boolean }>()
defineEmits<{ 'update:modelValue': [value: boolean] }>()
</script>

<template>
  <button
    type="button"
    class="switch"
    role="switch"
    :aria-checked="modelValue"
    :aria-label="label"
    @click="$emit('update:modelValue', !modelValue)"
  >
    <span class="switch__track"><span class="switch__knob"></span></span>
  </button>
</template>

<style scoped>
/* Taller than the track it shows, so it is easy to tap */
.switch {
  flex: none;
  display: flex;
  align-items: center;
  min-height: 2.75rem;
  padding: 0;
  border: 0;
  background: transparent;
}

.switch__track {
  box-sizing: border-box;
  width: 3.5rem;
  height: 2rem;
  padding: 0.25rem;
  border-radius: 1rem;
  background: #3b4652;
}

.switch__knob {
  display: block;
  width: 1.5rem;
  height: 1.5rem;
  border-radius: 50%;
  background: #fff;
  transition: transform 0.15s;
}

.switch[aria-checked='true'] .switch__track {
  background: #1f9d55;
}

.switch[aria-checked='true'] .switch__knob {
  transform: translateX(1.5rem);
}

@media (prefers-reduced-motion: reduce) {
  .switch__knob {
    transition: none;
  }
}
</style>

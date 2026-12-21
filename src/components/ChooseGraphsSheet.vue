<script setup lang="ts">
import { ref } from 'vue'
import { useBackInterceptor } from '@/composables/useBackButton'
import { isTrendCardOn, setTrendCard } from '@/lib/settings'
import { TREND_CARDS } from '@/lib/trends'

/**
 * Turns the cards of the Trends screen on and off (#239). A tap applies at once and the sheet
 * stays open for more; Done, a tap outside or Android back closes it.
 */
const emit = defineEmits<{ close: [] }>()

useBackInterceptor(ref(true), () => emit('close'))
</script>

<template>
  <div class="backdrop" @click.self="emit('close')">
    <div class="sheet" role="dialog" aria-modal="true" aria-label="Choose graphs">
      <h2>Choose graphs</h2>
      <button
        v-for="card in TREND_CARDS"
        :key="card.id"
        class="option"
        :aria-pressed="isTrendCardOn(card.id)"
        @click="setTrendCard(card.id, !isTrendCardOn(card.id))"
      >
        {{ card.label }}
      </button>
      <button class="btn" @click="emit('close')">Done</button>
    </div>
  </div>
</template>

<style scoped>
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 10;
  display: flex;
  align-items: flex-end;
  background: rgb(0 0 0 / 0.65);
}

.sheet {
  box-sizing: border-box;
  width: 100%;
  max-height: 80vh;
  padding: 1.25rem;
  overflow-y: auto;
  border-radius: 1rem 1rem 0 0;
  background: #1a2027;
}

.sheet h2 {
  margin: 0 0 0.75rem;
  font-size: 1.3rem;
}

.option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  width: 100%;
  min-height: 3.5rem;
  padding: 0 0.5rem;
  border: 0;
  border-bottom: 1px solid #2a323b;
  background: none;
  color: #f4f6f8;
  font-size: 1.1rem;
  text-align: left;
}

.option[aria-pressed='true'] {
  border-radius: 0.5rem;
  background: #26303a;
  font-weight: 700;
}

.option[aria-pressed='true']::after {
  content: '✓';
  color: #6fb3ff;
  font-weight: 800;
}

.btn {
  width: 100%;
  min-height: 3.5rem;
  margin-top: 0.9rem;
  border: 0;
  border-radius: 1rem;
  background: #2f7de1;
  color: #fff;
  font-size: 1.1rem;
  font-weight: 700;
}
</style>

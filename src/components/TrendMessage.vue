<script setup lang="ts">
/** A Trends card without its graph (#266): loading, failed or empty, at the height it will have */
defineProps<{ title: string; text: string; retry?: boolean }>()
const emit = defineEmits<{ retry: [] }>()
</script>

<template>
  <section class="card">
    <h2>{{ title }}</h2>
    <div class="message" role="status">
      <p>{{ text }}</p>
      <button v-if="retry" class="btn" @click="emit('retry')">Retry</button>
    </div>
  </section>
</template>

<style scoped src="./trendCard.css"></style>
<style scoped>
.message {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1rem;
  /* The graph and the line above it */
  min-height: 212px;
  color: #9aa5b1;
  text-align: center;
  font-variant-numeric: tabular-nums;
}

.message p {
  margin: 0;
}

.btn {
  min-height: 3rem;
  padding: 0 1.75rem;
  border: 0;
  border-radius: 1rem;
  background: #3b4652;
  color: #fff;
  font-size: 1rem;
  font-weight: 700;
}
</style>

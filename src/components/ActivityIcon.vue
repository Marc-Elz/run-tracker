<script setup lang="ts">
import type { Activity } from '@/lib/db/runRepository'

/**
 * A runner or a bicycle (#258), in the colour and size of the text around it. Give it a `label`
 * when it stands alone; without one it is decoration and screen readers skip it.
 */
defineProps<{ activity: Activity; label?: string }>()
</script>

<template>
  <svg
    class="activity-icon"
    viewBox="0 0 24 24"
    :data-activity="activity"
    :role="label ? 'img' : undefined"
    :aria-label="label"
    :aria-hidden="label ? undefined : true"
  >
    <template v-if="activity === 'ride'">
      <circle cx="5.5" cy="16.5" r="4" />
      <circle cx="18.5" cy="16.5" r="4" />
      <path d="M5.5 16.5L9 9.5h6.7L12 16.5zM9 9.5l3 7M18.5 16.5l-4-10H17M7 7h3.5M9 9.5L8.3 7" />
    </template>
    <template v-else>
      <circle cx="15" cy="4.5" r="1.8" />
      <path d="M13 8.5L10.5 14l3.5 3-1 4.5M10.5 14l-2 4h-4M7 11.5l2-3h4l2.5 3H19" />
    </template>
  </svg>
</template>

<style scoped>
.activity-icon {
  flex: none;
  width: 1.4em;
  height: 1.4em;
  vertical-align: -0.35em;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}
</style>

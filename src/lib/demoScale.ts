import { ref, watch } from 'vue'
import type { Map as MapLibreMap } from 'maplibre-gl'

/*
 * Web demo only (#200): on a large screen the phone-width column is scaled up as one block, so
 * the app keeps its phone layout (412 CSS px wide) but fills the window height. App.vue applies
 * the scale to `.shell--demo` through the `--demo-scale` variable set here.
 */

/** Layout height the column is fitted to: a phone on which every screen fits as at 915 px */
export const DEMO_HEIGHT = 800
/** Width of the demo column in CSS px, as `max-width` on `.shell--demo` */
export const DEMO_WIDTH = 412
/** Largest scale, so a 4K screen at 100 % gets a big phone, not a giant one */
export const DEMO_MAX_SCALE = 2

/** Scale for a window: fit 800 px of height, never wider than the window, between 1 and 2 */
export function demoScaleFor(width: number, height: number): number {
  const fit = Math.min(height / DEMO_HEIGHT, width / DEMO_WIDTH)
  return Math.min(DEMO_MAX_SCALE, Math.max(1, fit))
}

/** The current scale; stays 1 outside the demo */
export const demoScale = ref(1)

/** Starts following the window size. Called once from main.ts, in the demo build only. */
export function startDemoScale(): void {
  const update = () => {
    demoScale.value = demoScaleFor(window.innerWidth, window.innerHeight)
    document.documentElement.style.setProperty('--demo-scale', String(demoScale.value))
  }
  update()
  window.addEventListener('resize', update)
}

/**
 * Keeps a map sharp in the scaled column: its canvas is drawn for the column's unscaled size, so
 * it renders at devicePixelRatio × scale. Does nothing outside the demo, where MapLibre keeps
 * following devicePixelRatio itself. Returns a function that stops following.
 */
export function followDemoScale(map: MapLibreMap): () => void {
  if (import.meta.env.VITE_DEMO !== 'true') return () => {}
  return watch(demoScale, (scale) => map.setPixelRatio(window.devicePixelRatio * scale), {
    immediate: true,
  })
}

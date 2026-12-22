<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl'
import { mapStyleUrl } from '@/lib/mapStyle'
import { BLANK_STYLE, loadMapLibre } from '@/lib/mapSetup'
import { followDemoScale } from '@/lib/demoScale'
import type { RouteOverview } from '@/lib/routeOverview'

const props = withDefaults(
  defineProps<{
    /** Drawn in this order, so the last one is on top (the heatmap passes oldest first) */
    overviews: RouteOverview[]
    /** The run to highlight, null for none */
    selectedId: string | null
    /** 'heat': every route in one see-through colour; 'training': each in its own colour (#209) */
    mode?: 'heat' | 'training'
    /** Colour of each run in training mode; a run missing here draws grey */
    colors?: ReadonlyMap<string, string>
  }>(),
  { mode: 'heat', colors: () => new Map() },
)
const emit = defineEmits<{
  /** Runs whose line is under the tap, in no particular order; empty when the tap hit nothing */
  tap: [runIds: string[]]
}>()

/** Width of the invisible line that catches taps, so a thumb can hit a thin route */
const HIT_WIDTH_PX = 24
const HEAT_COLOR = '#f5c451'
const FALLBACK_COLOR = '#7d8790'

const el = ref<HTMLDivElement | null>(null)
const styleUrl = mapStyleUrl()
// Why the background map is missing, shown over the map; the routes are still drawn
const problem = ref<string | null>(styleUrl ? null : 'Map unavailable: add a map key in Settings')

let map: MapLibreMap | null = null
let stopDemoScale = () => {}
let fallbackUsed = styleUrl === null

function routesData() {
  return {
    type: 'FeatureCollection' as const,
    features: props.overviews.flatMap((o) =>
      o.lines.map((coordinates) => ({
        type: 'Feature' as const,
        properties: { runId: o.runId, color: props.colors.get(o.runId) ?? FALLBACK_COLOR },
        geometry: { type: 'LineString' as const, coordinates },
      })),
    ),
  }
}

function allBounds(): [number, number, number, number] | null {
  let all: [number, number, number, number] | null = null
  for (const { bounds } of props.overviews) {
    if (!bounds) continue
    all = all
      ? [
          Math.min(all[0], bounds[0]),
          Math.min(all[1], bounds[1]),
          Math.max(all[2], bounds[2]),
          Math.max(all[3], bounds[3]),
        ]
      : [...bounds]
  }
  return all
}

function linePaint() {
  return props.mode === 'training'
    ? { color: ['get', 'color'] as ['get', string], opacity: 0.85 }
    : { color: HEAT_COLOR, opacity: 0.3 }
}

/**
 * Put the routes on the map when they are missing: on load, and after a style change (the no-key
 * fallback's `setStyle` drops all sources). Built from the current props, so the fallback keeps
 * the mode and the filter. Does nothing when they are there, because `setPaintProperty` in
 * `updateRoutes` fires `styledata` too.
 */
function drawRoutes() {
  if (!map || !map.isStyleLoaded() || map.getSource('routes')) return
  const paint = linePaint()
  map.addSource('routes', { type: 'geojson', data: routesData() })
  const line = { 'line-cap': 'round', 'line-join': 'round' } as const
  map.addLayer({
    id: 'routes-line',
    type: 'line',
    source: 'routes',
    layout: line,
    paint: { 'line-color': paint.color, 'line-width': 3, 'line-opacity': paint.opacity },
  })
  map.addLayer({
    id: 'routes-hit',
    type: 'line',
    source: 'routes',
    layout: line,
    paint: { 'line-color': '#000000', 'line-width': HIT_WIDTH_PX, 'line-opacity': 0 },
  })
  map.addLayer({
    id: 'routes-selected',
    type: 'line',
    source: 'routes',
    layout: line,
    filter: ['==', ['get', 'runId'], props.selectedId ?? ''],
    paint: { 'line-color': '#ffffff', 'line-width': 6, 'line-opacity': 1 },
  })
}

function onClick(event: { point: { x: number; y: number } }) {
  if (!map) return
  const r = HIT_WIDTH_PX / 2
  const { x, y } = event.point
  const features = map.queryRenderedFeatures(
    [
      [x - r, y - r],
      [x + r, y + r],
    ],
    { layers: ['routes-hit'] },
  )
  emit('tap', [...new Set(features.map((f) => String(f.properties.runId)))])
}

/** A change of routes, mode or colours: updated in place, so the map never rebuilds or refits */
function updateRoutes() {
  const source = map?.getSource('routes') as GeoJSONSource | undefined
  // Before load or mid style swap: drawRoutes will build them from the props when it can
  if (!map || !source || !map.getLayer('routes-line')) return
  source.setData(routesData())
  const paint = linePaint()
  map.setPaintProperty('routes-line', 'line-color', paint.color)
  map.setPaintProperty('routes-line', 'line-opacity', paint.opacity)
}

watch(() => [props.overviews, props.mode, props.colors], updateRoutes)

watch(
  () => props.selectedId,
  (id) => {
    if (map?.getLayer('routes-selected')) {
      map.setFilter('routes-selected', ['==', ['get', 'runId'], id ?? ''])
    }
  },
)

onMounted(async () => {
  if (!el.value) return
  const maplibregl = await loadMapLibre()
  if (!el.value) return // unmounted while loading

  const bounds = allBounds()
  const instance = new maplibregl.Map({
    container: el.value,
    style: styleUrl ?? BLANK_STYLE,
    attributionControl: { compact: true },
    ...(bounds
      ? { bounds, fitBoundsOptions: { padding: 40, maxZoom: 15 } }
      : { center: [0, 0] as [number, number], zoom: 1 }),
  })
  map = instance
  stopDemoScale = followDemoScale(instance)

  instance.on('load', drawRoutes)
  instance.on('styledata', drawRoutes)
  instance.on('click', onClick)
  instance.on('error', () => {
    if (!instance.isStyleLoaded() && !fallbackUsed) {
      // The style itself failed (offline, bad key): keep the routes on a plain background
      fallbackUsed = true
      problem.value = 'Map unavailable: could not load the map'
      instance.setStyle(BLANK_STYLE)
    } else if (!problem.value) {
      problem.value = 'Some map tiles could not load'
    }
  })
})

onBeforeUnmount(() => {
  stopDemoScale()
  map?.remove()
  map = null
})
</script>

<template>
  <div class="routes-map">
    <div ref="el" class="routes-map__canvas" />
    <!-- The map's own message first, then what the screen puts on top (legend, notes) -->
    <div class="routes-map__top">
      <p v-if="problem" class="routes-map__problem" role="status">{{ problem }}</p>
      <slot />
    </div>
  </div>
</template>

<style scoped>
.routes-map {
  position: absolute;
  inset: 0;
  background: #1a2027;
}

.routes-map__canvas {
  position: absolute;
  inset: 0;
}

.routes-map__top {
  position: absolute;
  top: 0.5rem;
  left: 0.5rem;
  right: 0.5rem;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.5rem;
  pointer-events: none;
}

.routes-map__problem {
  align-self: stretch;
  margin: 0;
  padding: 0.5rem 0.75rem;
  border-radius: 0.5rem;
  background: rgb(92 58 18 / 0.92);
  color: #ffe2b8;
  font:
    0.9rem system-ui,
    sans-serif;
  pointer-events: none;
}
</style>

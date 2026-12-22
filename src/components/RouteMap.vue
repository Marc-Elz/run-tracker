<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl'
import { mapStyleUrl } from '@/lib/mapStyle'
import { BLANK_STYLE, loadMapLibre } from '@/lib/mapSetup'
import { followDemoScale } from '@/lib/demoScale'
import type { LngLat, RunSummary } from '@/lib/runSummary'
import type { PauseRow } from '@/lib/runPauses'
import { isDimmed, STRETCH_COLORS, type RunPartKind, type Stretch } from '@/lib/runParts'

const props = defineProps<{
  route: Pick<RunSummary, 'lines' | 'start' | 'end' | 'bounds'>
  /** Auto-pauses to mark (#154): each with its position and spot, if it has one */
  pauses?: Pick<PauseRow, 'position' | 'spot'>[]
  /** The pause shown: its dot is larger and the map centres on it */
  selected?: number | null
  /** Where recording stopped because the app was killed (#81), null when nothing was lost */
  lostSpot?: LngLat | null
  /** The route split by part of a session run (#152), each in its own colour; none for a free run */
  stretches?: Stretch[]
  /** The part picked: stretches outside it are drawn faint */
  part?: RunPartKind
}>()
const emit = defineEmits<{ 'select-pause': [position: number] }>()

const el = ref<HTMLDivElement | null>(null)
const styleUrl = mapStyleUrl()
// Why the background map is missing, shown over the map; the route is still drawn
const problem = ref<string | null>(styleUrl ? null : 'Map unavailable: add a map key in Settings')
const hasRoute = computed(() => props.route.start !== null)

let map: MapLibreMap | null = null
let stopDemoScale = () => {}
let fallbackUsed = styleUrl === null

function routeData() {
  const point = (coordinates: LngLat | null, kind: string) =>
    coordinates
      ? [
          {
            type: 'Feature' as const,
            properties: { kind },
            geometry: { type: 'Point' as const, coordinates },
          },
        ]
      : []
  return {
    line: {
      type: 'FeatureCollection' as const,
      features: lineData(),
    },
    ends: {
      type: 'FeatureCollection' as const,
      features: [...point(props.route.start, 'start'), ...point(props.route.end, 'end')],
    },
  }
}

/** One line per stretch of a session run, or the plain route in the main colour */
function lineData() {
  const stretches: Stretch[] = props.stretches?.length
    ? props.stretches
    : [{ kind: 'main', lines: props.route.lines }]
  return stretches.flatMap((stretch) =>
    stretch.lines.map((coordinates) => ({
      type: 'Feature' as const,
      properties: {
        kind: stretch.kind,
        dim: isDimmed(stretch.kind, props.part ?? 'full'),
      },
      geometry: { type: 'LineString' as const, coordinates },
    })),
  )
}

function pauseData() {
  return {
    type: 'FeatureCollection' as const,
    features: (props.pauses ?? []).flatMap((p) =>
      p.spot
        ? [
            {
              type: 'Feature' as const,
              properties: { position: p.position, selected: p.position === props.selected },
              geometry: { type: 'Point' as const, coordinates: p.spot },
            },
          ]
        : [],
    ),
  }
}

function lostData() {
  return {
    type: 'FeatureCollection' as const,
    features: props.lostSpot
      ? [
          {
            type: 'Feature' as const,
            properties: {},
            geometry: { type: 'Point' as const, coordinates: props.lostSpot },
          },
        ]
      : [],
  }
}

function drawRoute() {
  if (!map || !map.isStyleLoaded() || map.getSource('route')) return
  const { line, ends } = routeData()
  map.addSource('route', { type: 'geojson', data: line })
  map.addSource('route-ends', { type: 'geojson', data: ends })
  map.addLayer({
    id: 'route-line',
    type: 'line',
    source: 'route',
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': [
        'match',
        ['get', 'kind'],
        'edge',
        STRETCH_COLORS.edge,
        'rest',
        STRETCH_COLORS.rest,
        STRETCH_COLORS.main,
      ],
      'line-opacity': ['case', ['get', 'dim'], 0.3, 1],
      'line-width': 5,
    },
  })
  // Auto-pauses (#154): orange, so they stand out on the amber line; larger when selected
  map.addSource('route-pauses', { type: 'geojson', data: pauseData() })
  map.addLayer({
    id: 'route-pauses',
    type: 'circle',
    source: 'route-pauses',
    paint: {
      'circle-radius': ['case', ['get', 'selected'], 11, 7],
      'circle-color': '#ff7a1a',
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': ['case', ['get', 'selected'], 3, 2],
    },
  })
  // Recording lost (#81): a dark ring in the warning colours, larger than the end dot so it still
  // shows when recording never came back and both sit on the last fix
  map.addSource('route-lost', { type: 'geojson', data: lostData() })
  map.addLayer({
    id: 'route-lost',
    type: 'circle',
    source: 'route-lost',
    paint: {
      'circle-radius': 12,
      'circle-color': '#2a2f36',
      'circle-stroke-color': '#ffe2b8',
      'circle-stroke-width': 3,
    },
  })
  map.addLayer({
    id: 'route-ends',
    type: 'circle',
    source: 'route-ends',
    paint: {
      'circle-radius': 8,
      'circle-color': ['match', ['get', 'kind'], 'start', '#1f9d55', '#d64545'],
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': 2,
    },
  })
}

onMounted(async () => {
  if (!el.value || !hasRoute.value) return
  const maplibregl = await loadMapLibre()
  if (!el.value) return // unmounted while loading

  const { bounds, start } = props.route
  const instance = new maplibregl.Map({
    container: el.value,
    style: styleUrl ?? BLANK_STYLE,
    // A page that scrolls: one finger scrolls the page, two move the map
    cooperativeGestures: true,
    attributionControl: { compact: true },
    ...(bounds && (bounds[0] !== bounds[2] || bounds[1] !== bounds[3])
      ? { bounds, fitBoundsOptions: { padding: 40, maxZoom: 17 } }
      : { center: start!, zoom: 15 }),
  })
  map = instance
  stopDemoScale = followDemoScale(instance)

  instance.on('load', drawRoute)
  instance.on('styledata', drawRoute)
  instance.on('click', 'route-pauses', (e) => {
    const position = e.features?.[0]?.properties?.position
    if (typeof position === 'number') emit('select-pause', position)
  })
  instance.on('mouseenter', 'route-pauses', () => (instance.getCanvas().style.cursor = 'pointer'))
  instance.on('mouseleave', 'route-pauses', () => (instance.getCanvas().style.cursor = ''))
  instance.on('error', () => {
    if (!instance.isStyleLoaded() && !fallbackUsed) {
      // The style itself failed (offline, bad key): keep the route on a plain background
      fallbackUsed = true
      problem.value = 'Map unavailable: could not load the map'
      instance.setStyle(BLANK_STYLE)
    } else if (!problem.value) {
      problem.value = 'Some map tiles could not load'
    }
  })
})

// A pause picked here or in the list: redraw the dots and centre the map on it
watch(
  () => [props.pauses, props.selected] as const,
  () => {
    if (!map) return
    const source = map.getSource('route-pauses') as GeoJSONSource | undefined
    source?.setData(pauseData())
    const spot = props.pauses?.find((p) => p.position === props.selected)?.spot
    if (spot) map.easeTo({ center: spot, duration: 400 })
  },
)

// Another part picked (#152): redraw the line, faint outside the part; the view does not move
watch(
  () => [props.stretches, props.part] as const,
  () => {
    const source = map?.getSource('route') as GeoJSONSource | undefined
    source?.setData({ type: 'FeatureCollection', features: lineData() })
  },
)

onBeforeUnmount(() => {
  stopDemoScale()
  map?.remove()
  map = null
})
</script>

<template>
  <div class="route-map">
    <div v-if="!hasRoute" class="route-map__message">No GPS points recorded</div>
    <template v-else>
      <div ref="el" class="route-map__canvas" />
      <p v-if="problem" class="route-map__problem" role="status">{{ problem }}</p>
    </template>
  </div>
</template>

<style scoped>
.route-map {
  position: relative;
  height: 45dvh;
  min-height: 16rem;
  background: #1a2027;
}

.route-map__canvas {
  position: absolute;
  inset: 0;
}

.route-map__message {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 100%;
  color: #9aa5b1;
  font:
    1rem system-ui,
    sans-serif;
}

.route-map__problem {
  position: absolute;
  top: 0.5rem;
  left: 0.5rem;
  right: 0.5rem;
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

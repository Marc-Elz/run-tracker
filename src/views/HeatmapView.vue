<script setup lang="ts">
import ActivityIcon from '@/components/ActivityIcon.vue'
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import RoutesMap from '@/components/RoutesMap.vue'
import TestRunTag from '@/components/TestRunTag.vue'
import PeriodStrip from '@/components/PeriodStrip.vue'
import RunFilterButton from '@/components/RunFilterButton.vue'
import RunFilterChips from '@/components/RunFilterChips.vue'
import RunFilterSheet from '@/components/RunFilterSheet.vue'
import { usePeriodStore } from '@/stores/period'
import { inPeriod, monthRange, periodLabel } from '@/lib/runPeriod'
import { useRunStore } from '@/stores/run'
import { useRunFilterStore } from '@/stores/runFilter'
import { useBackInterceptor } from '@/composables/useBackButton'
import { useLeaveScreen } from '@/composables/useLeaveScreen'
import { useRunFilter } from '@/composables/useRunFilter'
import {
  formatClock,
  formatDistanceKm,
  formatDuration,
  formatPace,
  formatRunCount,
  formatRunDate,
  runTitle,
} from '@/lib/format'
import { paceSecPerKm } from '@/lib/runStats'
import { heatmapMode, setHeatmapMode } from '@/lib/settings'
import { SESSION_TYPE_LABELS } from '@/lib/training'
import {
  familyGradient,
  filterOptions,
  NO_PROGRAM,
  NO_PROGRAM_COLOR,
  type RunColor,
} from '@/lib/trainingColors'
import type { RunRecord } from '@/lib/db/runRepository'
import type { RouteOverview } from '@/lib/routeOverview'

const run = useRunStore()
const periods = usePeriodStore()
const router = useRouter()

type Load = { state: 'loading' } | { state: 'error' } | { state: 'ready' }
const load = ref<Load>({ state: 'loading' })
const progress = ref<{ done: number; total: number } | null>(null)
const runs = ref(new Map<string, RunRecord>())
// Only runs that have a route to draw, oldest first, so the newest draws on top
const overviews = ref<RouteOverview[]>([])
const failed = ref(0)

// The colours are null when programs or sessions could not be read: the map then stays in Heat
// mode, without the filter and the toggle
const sheetOpen = ref(false)
const legendOpen = ref(true)

// The period (#229), shared with History: from the oldest route's month to now
const loadedAt = ref(Date.now())
const startOf = (id: string) => runs.value.get(id)?.startedAt ?? 0
const range = computed(() =>
  monthRange(
    overviews.value.map((o) => startOf(o.runId)),
    loadedAt.value,
  ),
)
const period = computed(() => (range.value ? periods.periodFor(range.value) : null))
const periodIds = computed(() =>
  overviews.value
    .map((o) => o.runId)
    .filter((id) => period.value !== null && inPeriod(startOf(id), period.value)),
)
const showAllTime = () => range.value && periods.showAll(range.value)

// The filter (#209), shared with History too (#248)
const runFilter = useRunFilterStore()
const {
  programs,
  colors,
  load: loadTraining,
  filtered,
  shownIds,
  options,
  keepTests,
  candidates,
  testCount,
  onlyHiddenTests,
} = useRunFilter(periodIds)
const mode = computed(() => (colors.value ? heatmapMode.value : 'heat'))
const colorOf = (id: string): RunColor => colors.value?.get(id) ?? NO_PROGRAM

const shown = computed(() => overviews.value.filter((o) => shownIds.value.has(o.runId)))
const lineColors = computed(
  () => new Map(shown.value.map((o) => [o.runId, colorOf(o.runId).color])),
)
// The filter offers what is in the period; the legend names what is shown now
const legend = computed(() =>
  colors.value ? filterOptions([...shownIds.value], colors.value, programs.value) : null,
)

const countText = computed(() =>
  formatRunCount(shown.value.length, keepTests(overviews.value.map((o) => o.runId)).length),
)

// "Show all runs" in the no-match box: no program filter and the whole time range
function showEverything() {
  runFilter.clear()
  showAllTime()
}
function programName(id: string | null) {
  return programs.value.find((p) => p.id === id)?.name ?? 'Program'
}

// Runs under the last tap, newest first, and which of them the card shows
const picked = ref<string[]>([])
const index = ref(0)
const selectedId = computed(() => picked.value[index.value] ?? null)
const selected = computed(() =>
  selectedId.value ? (runs.value.get(selectedId.value) ?? null) : null,
)
const selectedColor = computed(() => (selectedId.value ? colorOf(selectedId.value) : null))

async function loadRoutes() {
  load.value = { state: 'loading' }
  progress.value = null
  picked.value = []
  loadedAt.value = Date.now()
  try {
    const result = await run.loadOverviews((done, total) => (progress.value = { done, total }))
    runs.value = new Map(result.runs.map((r) => [r.id, r]))
    overviews.value = result.overviews
      .filter((o) => o.lines.length > 0)
      .sort((a, b) => startOf(a.runId) - startOf(b.runId))
    failed.value = result.failed
    await loadTraining(result.runs)
    load.value = { state: 'ready' }
  } catch (err) {
    console.warn('[db] could not load routes', err)
    load.value = { state: 'error' }
  }
}

function onTap(ids: string[]) {
  picked.value = ids
    .filter((id) => runs.value.has(id) && shownIds.value.has(id))
    .sort((a, b) => runs.value.get(b)!.startedAt - runs.value.get(a)!.startedAt)
  index.value = 0
}

function step(by: number) {
  const n = picked.value.length
  index.value = (index.value + by + n) % n
}

function openRun() {
  if (selectedId.value) void router.push({ name: 'run-summary', params: { id: selectedId.value } })
}

// A run the filter hides can't stay selected
watch(shownIds, (ids) => {
  picked.value = picked.value.filter((id) => ids.has(id))
  index.value = Math.min(index.value, Math.max(0, picked.value.length - 1))
})

// ‹ and Android back go back to History; Android back closes the selection first
// (and the filter sheet before that, see RunFilterSheet)
const goBack = useLeaveScreen(() => ({ name: 'history' }))
useBackInterceptor(
  computed(() => picked.value.length > 0),
  () => (picked.value = []),
)

onMounted(loadRoutes)
</script>

<template>
  <main class="heatmap">
    <header class="bar">
      <button class="back" @click="goBack()">‹ Back</button>
      <span v-if="load.state === 'ready' && overviews.length > 0" class="count">
        {{ countText }}
      </span>
    </header>

    <div class="stage">
      <p v-if="load.state === 'loading'" class="message" role="status">
        {{ progress ? `Preparing routes… ${progress.done} / ${progress.total}` : 'Loading…' }}
      </p>

      <section v-else-if="load.state === 'error'" class="message">
        <p>Could not load routes</p>
        <button class="btn" @click="loadRoutes()">Retry</button>
      </section>

      <p v-else-if="overviews.length === 0" class="message">
        No routes to show yet. Record a run on the Run tab.
      </p>

      <template v-else>
        <RoutesMap
          :overviews="shown"
          :selected-id="selectedId"
          :mode="mode"
          :colors="lineColors"
          @tap="onTap"
        >
          <p v-if="failed > 0" class="skipped" role="status">
            {{ failed }} {{ failed === 1 ? 'run' : 'runs' }} could not be drawn
          </p>

          <section v-if="mode === 'training' && legend" class="legend" aria-label="Legend">
            <button
              class="legend__toggle"
              :aria-expanded="legendOpen"
              @click="legendOpen = !legendOpen"
            >
              Legend {{ legendOpen ? '▴' : '▾' }}
            </button>
            <ul v-if="legendOpen" class="legend__list">
              <li v-for="p in legend.programs" :key="p.id" class="legend__item">
                <span class="legend__name">{{ p.name }}</span>
                <span class="legend__ramp" :style="{ background: familyGradient(p.family) }" />
              </li>
              <li v-if="legend.none > 0" class="legend__item">
                <span class="legend__name">No program</span>
                <span class="legend__ramp" :style="{ background: NO_PROGRAM_COLOR }" />
              </li>
            </ul>
          </section>
        </RoutesMap>
        <section v-if="periodIds.length === 0 && period" class="nomatch" role="status">
          <p>No runs in {{ periodLabel(period) }}</p>
          <button class="btn" @click="showAllTime()">Show all time</button>
        </section>
        <section v-else-if="onlyHiddenTests" class="nomatch" role="status">
          <p>Only test runs here</p>
          <button v-if="options" class="btn" @click="runFilter.tests = 'include'">
            Show test runs
          </button>
        </section>
        <section v-else-if="shown.length === 0" class="nomatch" role="status">
          <p>No runs match these filters</p>
          <button class="btn" @click="showEverything()">Show all runs</button>
        </section>

        <section v-if="selected" class="card" aria-label="Selected run">
          <div class="card__head">
            <div class="card__title">
              <span class="card__name">
                <ActivityIcon
                  v-if="selected.activity === 'ride'"
                  activity="ride"
                  label="Bike ride"
                />
                {{ runTitle(selected) }}
              </span>
              <span class="card__when">
                {{ formatRunDate(selected.startedAt) }} · {{ formatClock(selected.startedAt) }}
                <TestRunTag v-if="selected.test" />
              </span>
            </div>
            <div v-if="picked.length > 1" class="pager">
              <button class="pager__btn" aria-label="Previous run" @click="step(-1)">‹</button>
              <span class="pager__count">{{ index + 1 }}/{{ picked.length }}</span>
              <button class="pager__btn" aria-label="Next run" @click="step(1)">›</button>
            </div>
          </div>
          <p v-if="colors && selectedColor" class="card__session">
            <span class="swatch" :style="{ background: selectedColor.color }" />
            <span v-if="selectedColor.programId === null">No program</span>
            <span v-else>
              {{ programName(selectedColor.programId) }} · {{ selectedColor.label }}
              <template v-if="selectedColor.type">
                · {{ SESSION_TYPE_LABELS[selectedColor.type] }}
              </template>
            </span>
          </p>
          <p class="card__stats">
            {{ formatDistanceKm(selected.distanceM) }} km ·
            {{ formatDuration(selected.elapsedMs) }} ·
            {{ formatPace(paceSecPerKm(selected.elapsedMs, selected.distanceM)) }} /km
          </p>
          <button class="btn btn--primary" @click="openRun()">Open</button>
        </section>
      </template>
    </div>

    <RunFilterChips v-if="load.state === 'ready' && filtered" :programs="programs" />

    <PeriodStrip
      v-if="load.state === 'ready' && range && period && range.from !== range.to"
      :range="range"
      :period="period"
      :is-default="periods.isDefault(range)"
      :is-all="periods.isAll(range)"
      @change="periods.choose($event)"
      @default="periods.resetToDefault()"
      @all="showAllTime()"
    />

    <footer v-if="load.state === 'ready' && overviews.length > 0" class="tools">
      <template v-if="colors">
        <RunFilterButton @click="sheetOpen = true" />
        <div class="segment" role="group" aria-label="Route colours">
          <button
            class="segment__btn"
            :aria-pressed="mode === 'heat'"
            @click="setHeatmapMode('heat')"
          >
            Heat
          </button>
          <button
            class="segment__btn"
            :aria-pressed="mode === 'training'"
            @click="setHeatmapMode('training')"
          >
            Training
          </button>
        </div>
      </template>
      <p v-else class="tools__note" role="status">Training colours unavailable</p>
    </footer>

    <RunFilterSheet
      v-if="sheetOpen && options"
      :options="options"
      :total="candidates.length"
      :test-count="testCount"
      :summary="countText"
      @close="sheetOpen = false"
    />
  </main>
</template>

<style scoped>
.heatmap {
  box-sizing: border-box;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: #101418;
  color: #f4f6f8;
  font-family: system-ui, sans-serif;
}

.bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 3.5rem;
  padding: env(safe-area-inset-top) 1rem 0 0.5rem;
}

.back {
  min-height: 3.5rem;
  padding: 0 1rem;
  border: 0;
  background: none;
  color: #f4f6f8;
  font-size: 1.1rem;
  font-weight: 600;
}

.count {
  color: #9aa5b1;
  font-variant-numeric: tabular-nums;
}

.stage {
  position: relative;
  flex: 1;
  min-height: 0;
}

.message {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1rem;
  height: 100%;
  margin: 0;
  padding: 0 1.5rem;
  box-sizing: border-box;
  text-align: center;
  color: #9aa5b1;
  font-size: 1.1rem;
}

.skipped {
  margin: 0;
  padding: 0.25rem 0.6rem;
  border-radius: 0.5rem;
  background: rgb(26 32 39 / 0.9);
  color: #9aa5b1;
  font-size: 0.85rem;
  pointer-events: none;
}

.card {
  position: absolute;
  left: 0.75rem;
  right: 0.75rem;
  bottom: 0.75rem;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 1rem;
  border-radius: 1rem;
  background: #1a2027;
  box-shadow: 0 2px 12px rgb(0 0 0 / 0.5);
}

.card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}

.card__title {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.card__name {
  overflow: hidden;
  font-size: 1.2rem;
  font-weight: 700;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card__when {
  font-size: 0.85rem;
  color: #9aa5b1;
}

.card__stats {
  margin: 0;
  font-size: 1.1rem;
  font-variant-numeric: tabular-nums;
}

.pager {
  display: flex;
  align-items: center;
  flex: none;
}

.pager__btn {
  width: 3.5rem;
  min-height: 3.5rem;
  border: 0;
  background: none;
  color: #f4f6f8;
  font-size: 1.6rem;
}

.pager__count {
  min-width: 2.5rem;
  text-align: center;
  color: #9aa5b1;
  font-variant-numeric: tabular-nums;
}

.btn {
  min-height: 3.5rem;
  padding: 0 1.5rem;
  border: 0;
  border-radius: 1rem;
  background: #2a2f36;
  color: #fff;
  font-size: 1.1rem;
  font-weight: 700;
}

.btn--primary {
  background: #2f7de1;
}
.legend {
  max-width: 16rem;
  border-radius: 0.75rem;
  background: rgb(26 32 39 / 0.92);
  pointer-events: auto;
}

.legend__toggle {
  min-height: 2.75rem;
  padding: 0 0.9rem;
  border: 0;
  background: none;
  color: #f4f6f8;
  font-size: 0.95rem;
  font-weight: 600;
}

.legend__list {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin: 0;
  padding: 0 0.9rem 0.75rem;
  list-style: none;
}

.legend__item {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  font-size: 0.9rem;
}

.legend__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.legend__ramp {
  width: 9rem;
  height: 0.6rem;
  border-radius: 0.3rem;
}

.card__session {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin: 0;
  font-size: 1rem;
}

.swatch {
  display: inline-block;
  flex: none;
  width: 1.5rem;
  height: 1rem;
  border-radius: 0.3rem;
}

.nomatch {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1rem;
  padding: 0 1.5rem;
  color: #c9d1d9;
  font-size: 1.1rem;
  text-align: center;
  pointer-events: none;
}

.nomatch p {
  margin: 0;
  padding: 0.5rem 1rem;
  border-radius: 0.75rem;
  background: rgb(26 32 39 / 0.92);
}

.nomatch .btn {
  pointer-events: auto;
}

.tools {
  display: flex;
  align-items: stretch;
  gap: 0.5rem;
  padding: 0.5rem 0.75rem;
  background: #101418;
}

.tools__note {
  margin: 0;
  padding: 0.75rem 0.25rem;
  color: #9aa5b1;
}

.segment {
  display: flex;
  flex: none;
  padding: 0.25rem;
  border-radius: 1rem;
  background: #2a2f36;
}

.segment__btn {
  min-width: 4.5rem;
  min-height: 3rem;
  padding: 0 0.75rem;
  border: 0;
  border-radius: 0.8rem;
  background: none;
  color: #9aa5b1;
  font-size: 1rem;
  font-weight: 700;
}

.segment__btn[aria-pressed='true'] {
  background: #2f7de1;
  color: #fff;
}
</style>

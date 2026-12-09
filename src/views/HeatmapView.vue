<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import RoutesMap from '@/components/RoutesMap.vue'
import PeriodStrip from '@/components/PeriodStrip.vue'
import { usePeriodStore } from '@/stores/period'
import { inPeriod, monthRange, periodLabel } from '@/lib/runPeriod'
import { useRunStore } from '@/stores/run'
import { useTrainingStore } from '@/stores/training'
import { useBackInterceptor } from '@/composables/useBackButton'
import { useLeaveScreen } from '@/composables/useLeaveScreen'
import {
  formatClock,
  formatDistanceKm,
  formatDuration,
  formatPace,
  formatRunDate,
  runTitle,
} from '@/lib/format'
import { paceSecPerKm } from '@/lib/runStats'
import { heatmapMode, setHeatmapMode } from '@/lib/settings'
import { SESSION_TYPE_LABELS, type ProgramSummary, type SessionType } from '@/lib/training'
import {
  familyRamp,
  filterOptions,
  filterRuns,
  isFiltered,
  NO_FILTER,
  NO_PROGRAM,
  NO_PROGRAM_COLOR,
  runColors,
  toggled,
  type ColorFamily,
  type RunColor,
  type RunFilter,
} from '@/lib/trainingColors'
import type { RunRecord } from '@/lib/db/runRepository'
import type { RouteOverview } from '@/lib/routeOverview'

const run = useRunStore()
const training = useTrainingStore()
const periods = usePeriodStore()
const router = useRouter()

type Load = { state: 'loading' } | { state: 'error' } | { state: 'ready' }
const load = ref<Load>({ state: 'loading' })
const progress = ref<{ done: number; total: number } | null>(null)
const runs = ref(new Map<string, RunRecord>())
// Only runs that have a route to draw, oldest first, so the newest draws on top
const overviews = ref<RouteOverview[]>([])
const failed = ref(0)

// Training colours (#209); null when programs or sessions could not be read: the map then stays
// in Heat mode, without the filter and the toggle
const programs = ref<ProgramSummary[]>([])
const colors = ref<Map<string, RunColor> | null>(null)
// Not remembered: a filter left on would hide runs the next time
const filter = ref<RunFilter>(NO_FILTER)
const sheetOpen = ref(false)
// The chips of the active filter, or one summary line when folded; open again on every visit
const chipsOpen = ref(true)
const legendOpen = ref(true)

const mode = computed(() => (colors.value ? heatmapMode.value : 'heat'))
const colorOf = (id: string): RunColor => colors.value?.get(id) ?? NO_PROGRAM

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

const shownIds = computed(
  () =>
    new Set(
      colors.value ? filterRuns(periodIds.value, colors.value, filter.value) : periodIds.value,
    ),
)
const shown = computed(() => overviews.value.filter((o) => shownIds.value.has(o.runId)))
const lineColors = computed(
  () => new Map(shown.value.map((o) => [o.runId, colorOf(o.runId).color])),
)
// The filter offers what is in the period; the legend names what is shown now
const options = computed(() =>
  colors.value ? filterOptions(periodIds.value, colors.value, programs.value) : null,
)
const legend = computed(() =>
  colors.value ? filterOptions([...shownIds.value], colors.value, programs.value) : null,
)

const filtered = computed(() => isFiltered(filter.value))
// One chip per pick, programs first; each removes only itself
const chips = computed(() => [
  ...filter.value.programs.map((id) => ({
    key: `p-${id ?? 'none'}`,
    label: id === null ? 'No program' : programName(id),
    remove: () => toggleProgram(id),
  })),
  ...filter.value.types.map((type) => ({
    key: `t-${type}`,
    label: SESSION_TYPE_LABELS[type],
    remove: () => toggleType(type),
  })),
])
const filterText = computed(() => {
  const n = chips.value.length
  if (n === 0) return 'All runs'
  return n === 1 ? '1 filter on' : `${n} filters on`
})
// The folded line names the picks only: the Filter button below already counts them
const chipsSummary = computed(() => chips.value.map((c) => c.label).join(', '))
const countText = computed(() => {
  const total = overviews.value.length
  const n = shown.value.length
  const unit = total === 1 ? 'run' : 'runs'
  return n === total ? `${total} ${unit}` : `${n} of ${total} ${unit}`
})

const hasProgram = (id: string | null) => filter.value.programs.includes(id)
const hasType = (type: SessionType) => filter.value.types.includes(type)
const toggleProgram = (id: string | null) =>
  (filter.value = { ...filter.value, programs: toggled(filter.value.programs, id) })
const toggleType = (type: SessionType) =>
  (filter.value = { ...filter.value, types: toggled(filter.value.types, type) })
const allPrograms = () => (filter.value = { ...filter.value, programs: [] })
const allTypes = () => (filter.value = { ...filter.value, types: [] })
const clearFilter = () => (filter.value = NO_FILTER)
// "Show all runs" in the no-match box: no program filter and the whole time range
function showEverything() {
  clearFilter()
  showAllTime()
}
const gradient = (family: ColorFamily) => `linear-gradient(90deg, ${familyRamp(family).join(', ')})`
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

/** Programs and sessions, for the colours; a failure here costs the colours, not the map */
async function loadTraining(list: RunRecord[]) {
  try {
    const [all, sessions] = await Promise.all([training.listPrograms(), training.listAllSessions()])
    programs.value = all
    colors.value = runColors(list, sessions, all)
  } catch (err) {
    console.warn('[db] could not load training colours', err)
    colors.value = null
  }
}

async function loadRoutes() {
  load.value = { state: 'loading' }
  progress.value = null
  picked.value = []
  filter.value = NO_FILTER
  chipsOpen.value = true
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

// ‹ and Android back go back to History; Android back closes the sheet, then the selection first
const goBack = useLeaveScreen(() => ({ name: 'history' }))
useBackInterceptor(
  computed(() => picked.value.length > 0),
  () => (picked.value = []),
)
useBackInterceptor(sheetOpen, () => (sheetOpen.value = false))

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
                <span class="legend__ramp" :style="{ background: gradient(p.family) }" />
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
        <section v-else-if="shown.length === 0" class="nomatch" role="status">
          <p>No runs match these filters</p>
          <button class="btn" @click="showEverything()">Show all runs</button>
        </section>

        <section v-if="selected" class="card" aria-label="Selected run">
          <div class="card__head">
            <div class="card__title">
              <span class="card__name">{{ runTitle(selected) }}</span>
              <span class="card__when">
                {{ formatRunDate(selected.startedAt) }} · {{ formatClock(selected.startedAt) }}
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

    <section
      v-if="load.state === 'ready' && colors && filtered"
      class="chips"
      aria-label="Active filters"
    >
      <template v-if="chipsOpen">
        <div class="chips__list">
          <button
            v-for="c in chips"
            :key="c.key"
            class="chip"
            :aria-label="`Remove filter ${c.label}`"
            @click="c.remove()"
          >
            {{ c.label }}
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        <button class="chips__fold" aria-label="Fold the filters" @click="chipsOpen = false">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
        </button>
      </template>
      <button
        v-else
        class="chip chip--summary"
        aria-label="Show the filters"
        @click="chipsOpen = true"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6" /></svg>
        <svg class="chip__funnel" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 5h18l-7 8.5V19l-4 2v-7.5z" />
        </svg>
        <span class="chip__text">{{ chipsSummary }}</span>
      </button>
    </section>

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
        <button
          class="tool"
          :class="{ 'tool--on': filtered }"
          aria-haspopup="dialog"
          @click="sheetOpen = true"
        >
          <span class="tool__label">Filter</span>
          <span class="tool__value">{{ filterText }} ▾</span>
        </button>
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

    <div v-if="sheetOpen && options" class="backdrop" @click.self="sheetOpen = false">
      <div class="sheet" role="dialog" aria-modal="true" aria-label="Filter runs">
        <h2>Filter runs</h2>
        <ul class="options">
          <li class="options__heading">Program</li>
          <li>
            <button
              class="option"
              :aria-pressed="filter.programs.length === 0"
              @click="allPrograms()"
            >
              <span class="option__name">All programs</span>
              <span class="option__count">{{ periodIds.length }}</span>
            </button>
          </li>
          <li v-for="p in options.programs" :key="p.id">
            <button class="option" :aria-pressed="hasProgram(p.id)" @click="toggleProgram(p.id)">
              <span class="option__name">
                <span class="swatch" :style="{ background: gradient(p.family) }" />
                {{ p.name }}
              </span>
              <span class="option__count">{{ p.count }}</span>
            </button>
          </li>
          <li v-if="options.none > 0">
            <button class="option" :aria-pressed="hasProgram(null)" @click="toggleProgram(null)">
              <span class="option__name">
                <span class="swatch" :style="{ background: NO_PROGRAM_COLOR }" />
                No program
              </span>
              <span class="option__count">{{ options.none }}</span>
            </button>
          </li>
          <template v-if="options.types.length > 0">
            <li class="options__heading">Session type</li>
            <li>
              <button class="option" :aria-pressed="filter.types.length === 0" @click="allTypes()">
                <span class="option__name">All types</span>
                <span class="option__count">{{ periodIds.length }}</span>
              </button>
            </li>
            <li v-for="t in options.types" :key="t.type">
              <button class="option" :aria-pressed="hasType(t.type)" @click="toggleType(t.type)">
                <span class="option__name">{{ t.label }}</span>
                <span class="option__count">{{ t.count }}</span>
              </button>
            </li>
          </template>
        </ul>
        <button class="btn btn--primary" @click="sheetOpen = false">Done · {{ countText }}</button>
      </div>
    </div>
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

/* The active filter (#209): one chip per pick, or one folded line */
.chips {
  display: flex;
  align-items: flex-start;
  gap: 0.5rem;
  padding: 0.6rem 0.75rem 0;
  background: #101418;
}

.chip,
.chips__fold {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  min-height: 2.75rem;
  border: 0;
  border-radius: 1.4rem;
  color: #f4f6f8;
  font-size: 1rem;
  font-weight: 650;
}

.chip {
  padding: 0 0.6rem 0 1rem;
  background: #1d3a5f;
  box-shadow: inset 0 0 0 2px #2f7de1;
}

.chip svg,
.chips__fold svg {
  flex: none;
  width: 1.15rem;
  height: 1.15rem;
  fill: none;
  stroke: currentColor;
  stroke-width: 2.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.chips__list {
  display: flex;
  flex: 1;
  flex-wrap: wrap;
  gap: 0.5rem;
  min-width: 0;
}

.chips__fold {
  flex: none;
  justify-content: center;
  min-width: 2.75rem;
  background: #2a2f36;
  color: #c9d1d9;
}

.chip--summary {
  width: 100%;
  min-width: 0;
  padding: 0 1rem;
  text-align: left;
}

.chip__text {
  overflow: hidden;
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
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  width: 100%;
  max-height: 80vh;
  padding: 1.25rem;
  border-radius: 1rem 1rem 0 0;
  background: #1a2027;
}

.sheet h2 {
  margin: 0;
  font-size: 1.3rem;
}

.options {
  flex: 1;
  min-height: 0;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.options__heading {
  padding: 1rem 0.5rem 0.25rem;
  color: #9aa5b1;
  font-size: 0.9rem;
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

/* A ✓ after the count; kept as room when unticked, so the counts line up */
.option__count::after {
  content: '✓';
  margin-left: 0.6rem;
  visibility: hidden;
  color: #6fb3ff;
  font-weight: 800;
}

.option[aria-pressed='true'] .option__count::after {
  visibility: visible;
}

.option[aria-pressed='true'] {
  border-radius: 0.5rem;
  background: #26303a;
  font-weight: 700;
}

.option__name {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  min-width: 0;
}

.option__count {
  color: #9aa5b1;
  font-variant-numeric: tabular-nums;
}
</style>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRunStore } from '@/stores/run'
import {
  formatClock,
  formatDistanceKm,
  formatDuration,
  formatPace,
  formatRunCount,
  formatRunDate,
  runTitle,
} from '@/lib/format'
import { summarizeRuns } from '@/lib/historyStats'
import { paceSecPerKm } from '@/lib/runStats'
import type { RunRecord } from '@/lib/db/runRepository'
import TestRunTag from '@/components/TestRunTag.vue'
import ActivityIcon from '@/components/ActivityIcon.vue'
import ExportSummarySheet from '@/components/ExportSummarySheet.vue'
import PeriodStrip from '@/components/PeriodStrip.vue'
import RunFilterButton from '@/components/RunFilterButton.vue'
import RunFilterChips from '@/components/RunFilterChips.vue'
import RunFilterSheet from '@/components/RunFilterSheet.vue'
import { useRunFilter } from '@/composables/useRunFilter'
import { useRunFilterStore } from '@/stores/runFilter'
import { realRuns } from '@/lib/testRuns'
import { NO_PROGRAM, placeAndType } from '@/lib/trainingColors'
import { usePeriodStore } from '@/stores/period'
import { inPeriod, monthRange, periodLabel } from '@/lib/runPeriod'

const run = useRunStore()
const periodStore = usePeriodStore()

/** The small line under a row's title: the date when the title is a name, and "Imported" (#228) */
function rowNote(r: RunRecord): string {
  const parts: string[] = []
  if (r.name) parts.push(`${formatRunDate(r.startedAt)} · ${formatClock(r.startedAt)}`)
  if (r.source === 'gpx') parts.push('Imported')
  return parts.join(' · ')
}
const runs = ref<RunRecord[]>([])
const loading = ref(true)
const failed = ref(false)
const loadedAt = ref(Date.now())

// The period (#229), shared with the heatmap: the list, the third card and the records follow it
const range = computed(() =>
  monthRange(
    runs.value.map((r) => r.startedAt),
    loadedAt.value,
  ),
)
const period = computed(() => (range.value ? periodStore.periodFor(range.value) : null))
const isAll = computed(() => (range.value ? periodStore.isAll(range.value) : true))
const periodRuns = computed(() =>
  runs.value.filter((r) => period.value !== null && inPeriod(r.startedAt, period.value)),
)
const showAllTime = () => range.value && periodStore.showAll(range.value)

// The program and session type filter (#248), shared with the heatmap: works inside the period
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
} = useRunFilter(computed(() => periodRuns.value.map((r) => r.id)))
const shownRuns = computed(() => periodRuns.value.filter((r) => shownIds.value.has(r.id)))
const sheetOpen = ref(false)
const exportOpen = ref(false)

// What a row shows of its run's training (#181): the stripe's colour, grey without a program, and
// the program and session in words. Null while the training data can't be read: grey would then
// wrongly say "no program"
const rows = computed(() =>
  shownRuns.value.map((r) => {
    if (!colors.value) return { run: r, cue: null }
    const color = colors.value.get(r.id) ?? NO_PROGRAM
    return {
      run: r,
      cue: {
        color: color.color,
        program: programs.value.find((p) => p.id === color.programId)?.name ?? null,
        place: placeAndType(color),
      },
    }
  }),
)
const countText = computed(() =>
  formatRunCount(shownRuns.value.length, keepTests(runs.value.map((r) => r.id)).length),
)

// This week and this month count every run but test runs (#249), whatever the filter; the third card and the records only
// the period's, and of those the ones the filter keeps
const stats = computed(() => summarizeRuns(realRuns(runs.value), loadedAt.value))
const periodStats = computed(() => summarizeRuns(shownRuns.value, loadedAt.value))
const periods = computed(() => [
  { label: 'This week', totals: stats.value.week },
  { label: 'This month', totals: stats.value.month },
  {
    label: isAll.value || !period.value ? 'All time' : periodLabel(period.value),
    totals: periodStats.value.all,
  },
])

async function load() {
  loading.value = true
  failed.value = false
  loadedAt.value = Date.now()
  try {
    const list = await run.listFinished()
    // Before the list shows, so a filter that is already on never flashes the other runs
    await loadTraining(list)
    runs.value = list
  } catch (err) {
    console.warn('[db] could not list runs', err)
    failed.value = true
  } finally {
    loading.value = false
  }
}

onMounted(load)
</script>

<template>
  <main class="history">
    <header class="head">
      <h1>History</h1>
      <!-- Exports the runs listed below, so it follows the period and the filters (#302) -->
      <button
        v-if="shownRuns.length > 0"
        class="export"
        aria-haspopup="dialog"
        @click="exportOpen = true"
      >
        Export
      </button>
    </header>

    <div v-if="range && period && (range.from !== range.to || filtered)" class="sticky">
      <PeriodStrip
        v-if="range.from !== range.to"
        :range="range"
        :period="period"
        :is-default="periodStore.isDefault(range)"
        :is-all="isAll"
        @change="periodStore.choose($event)"
        @default="periodStore.resetToDefault()"
        @all="showAllTime()"
      />
      <RunFilterChips v-if="filtered" :programs="programs" />
    </div>

    <section v-if="failed" class="empty">
      <p>Could not load runs</p>
      <button class="btn" @click="load()">Retry</button>
    </section>

    <p v-else-if="!loading && runs.length === 0" class="empty">
      No runs yet. Record one on the Run tab.
    </p>

    <template v-else>
      <section v-if="runs.length > 0" class="stats" aria-label="Totals">
        <div v-for="p in periods" :key="p.label" class="stats__period">
          <span class="stats__label">{{ p.label }}</span>
          <span class="stats__distance">{{ formatDistanceKm(p.totals.distanceM) }} km</span>
          <span class="stats__detail">
            {{ formatDuration(p.totals.elapsedMs) }} · {{ p.totals.count }}
            {{ p.totals.count === 1 ? 'run' : 'runs' }}
          </span>
        </div>
        <p class="stats__records">
          Longest {{ formatDistanceKm(periodStats.longestM) }} km · Best pace
          {{ formatPace(periodStats.bestPaceSecPerKm) }} /km
        </p>
      </section>

      <div v-if="runs.length > 0" class="actions">
        <RunFilterButton v-if="options" @click="sheetOpen = true" />
        <RouterLink :to="{ name: 'heatmap' }" class="map-link">
          {{ isAll && !filtered ? 'Map of all routes' : 'Map of these routes' }}
        </RouterLink>
      </div>

      <section v-if="runs.length > 0 && periodRuns.length === 0 && period" class="empty">
        <p>No runs in {{ periodLabel(period) }}</p>
        <button class="btn" @click="showAllTime()">Show all time</button>
      </section>
      <section v-else-if="onlyHiddenTests" class="empty" role="status">
        <p>Only test runs here</p>
        <button v-if="options" class="btn" @click="runFilter.tests = 'include'">
          Show test runs
        </button>
      </section>
      <section v-else-if="runs.length > 0 && shownRuns.length === 0" class="empty" role="status">
        <p>No runs match these filters</p>
        <button class="btn" @click="runFilter.clear()">Clear filter</button>
      </section>

      <ul class="list">
        <li v-for="{ run: r, cue } in rows" :key="r.id">
          <RouterLink :to="{ name: 'run-summary', params: { id: r.id } }" class="row">
            <span
              v-if="cue"
              class="row__stripe"
              :style="{ background: cue.color }"
              aria-hidden="true"
            />
            <span class="row__head">
              <span class="row__when" :class="{ 'row__when--named': r.name }">
                <ActivityIcon v-if="r.activity === 'ride'" activity="ride" label="Bike ride" />
                {{ runTitle(r) }}
              </span>
              <span v-if="rowNote(r) || r.test" class="row__date">
                {{ rowNote(r) }} <TestRunTag v-if="r.test" />
              </span>
              <span v-if="cue?.place" class="row__training">
                <span class="row__program">{{ cue.program }}</span>
                <span class="row__place">{{ ` · ${cue.place}` }}</span>
              </span>
            </span>
            <span class="row__distance">{{ formatDistanceKm(r.distanceM) }} km</span>
            <span class="row__time">{{ formatDuration(r.elapsedMs) }}</span>
            <span class="row__pace"
              >{{ formatPace(paceSecPerKm(r.elapsedMs, r.distanceM)) }} /km</span
            >
            <span class="row__chevron" aria-hidden="true">›</span>
          </RouterLink>
        </li>
      </ul>
    </template>

    <RunFilterSheet
      v-if="sheetOpen && options"
      :options="options"
      :total="candidates.length"
      :test-count="testCount"
      :summary="countText"
      @close="sheetOpen = false"
    />
    <ExportSummarySheet v-if="exportOpen" :runs="shownRuns" @close="exportOpen = false" />
  </main>
</template>

<style scoped>
.history {
  box-sizing: border-box;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  /* No top padding: a sticky period strip (#229) would stop below it, with rows showing
     through above it; the title keeps the room for the status bar instead */
  padding: 0;
  background: #101418;
  color: #f4f6f8;
  font-family: system-ui, sans-serif;
}

.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  /* As high with the button as without it */
  min-height: 3rem;
  margin: max(1rem, env(safe-area-inset-top)) 0.5rem 0.5rem 1.5rem;
}

h1 {
  margin: 0;
}

.export {
  min-height: 3rem;
  padding: 0 1rem;
  border: 0;
  background: none;
  color: #f4f6f8;
  font-size: 1.1rem;
  font-weight: 600;
}

/* The period and the active filter stay in view while the list scrolls under it: below the status bar, with the
   gap above it filled so rows don't show through there */
.sticky {
  position: sticky;
  top: env(safe-area-inset-top, 0px);
  box-shadow: 0 calc(-1 * env(safe-area-inset-top, 0px)) 0 0 #101418;
  z-index: 1;
  margin-bottom: 0.75rem;
  background: #101418;
}

.sticky .period {
  padding-left: 1.5rem;
  padding-right: 1.5rem;
}

.sticky .chips {
  padding: 0.15rem 1.5rem 0.5rem;
}

.stats {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 0.5rem;
  margin: 0 1.5rem 1rem;
}

.stats__period {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  min-width: 0;
}

.stats__label {
  font-size: 0.8rem;
  color: #9aa5b1;
}

.stats__distance {
  font-size: 1.3rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.stats__detail {
  font-size: 0.8rem;
  color: #9aa5b1;
  font-variant-numeric: tabular-nums;
}

.stats__records {
  grid-column: 1 / -1;
  margin: 0.5rem 0 0;
  color: #9aa5b1;
  font-variant-numeric: tabular-nums;
}

/* Filter and map side by side, in equal halves; the map takes the row when there is no filter */
.actions {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  gap: 0.5rem;
  margin: 0 1.5rem 1rem;
}

.map-link {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 3.5rem;
  padding: 0 0.4rem;
  border-radius: 1rem;
  background: #3b4652;
  color: #fff;
  font-size: 1.1rem;
  font-weight: 700;
  line-height: 1.15;
  text-align: center;
  text-decoration: none;
}

.list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.row {
  position: relative;
  display: grid;
  grid-template-columns: 1fr auto auto auto;
  grid-template-areas:
    'when when when chevron'
    'distance time pace chevron';
  align-items: center;
  column-gap: 1rem;
  min-height: 4.5rem;
  box-sizing: border-box;
  padding: 0.75rem 1.5rem;
  border-top: 1px solid #2a2f36;
  color: inherit;
  text-decoration: none;
}

.row__head {
  grid-area: when;
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.row__when {
  overflow: hidden;
  font-size: 0.9rem;
  color: #9aa5b1;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row__when--named {
  font-size: 1.1rem;
  font-weight: 700;
  color: #f4f6f8;
}

.row__date {
  font-size: 0.85rem;
  color: #9aa5b1;
}

.row__stripe {
  position: absolute;
  inset: 0 auto 0 0;
  width: 6px;
}

/* A long program name is cut; the place and kind stay whole */
.row__training {
  display: flex;
  gap: 0.3rem;
  font-size: 0.9rem;
  font-weight: 600;
  color: #c9d1d9;
}

.row__program {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row__place {
  flex: none;
}

.row__distance {
  grid-area: distance;
  font-size: 1.5rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.row__time {
  grid-area: time;
  font-size: 1.1rem;
  font-variant-numeric: tabular-nums;
}

.row__pace {
  grid-area: pace;
  font-size: 1.1rem;
  color: #9aa5b1;
  font-variant-numeric: tabular-nums;
}

.row__chevron {
  grid-area: chevron;
  font-size: 1.8rem;
  color: #9aa5b1;
}

.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1rem;
  margin: 2rem 1.5rem;
  color: #9aa5b1;
}

.empty p {
  margin: 0;
}

.btn {
  min-height: 3.5rem;
  padding: 0 2rem;
  border: 0;
  border-radius: 1rem;
  background: #3b4652;
  color: #fff;
  font-size: 1.1rem;
  font-weight: 700;
}
</style>

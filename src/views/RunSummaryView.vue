<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import ActivityIcon from '@/components/ActivityIcon.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import ExportSummarySheet from '@/components/ExportSummarySheet.vue'
import PaceChart from '@/components/PaceChart.vue'
import RouteMap from '@/components/RouteMap.vue'
import RunPartPicker from '@/components/RunPartPicker.vue'
import TestRunTag from '@/components/TestRunTag.vue'
import RunSessionLink from '@/components/RunSessionLink.vue'
import { useRunStore } from '@/stores/run'
import {
  formatClock,
  formatClockSpan,
  formatDistanceKm,
  formatDuration,
  formatPace,
  formatRunDate,
  formatSpeed,
  MAX_RUN_NAME_LENGTH,
  runTitle,
} from '@/lib/format'
import { useBackInterceptor } from '@/composables/useBackButton'
import { useLeaveScreen } from '@/composables/useLeaveScreen'
import { buildGpx, gpxFileName } from '@/lib/gpx'
import { shareGpx } from '@/lib/shareRun'
import { buildRunSummary, buildSplits, toSegments, type RunSummary } from '@/lib/runSummary'
import {
  buildRunParts,
  partHasRoute,
  partStats,
  STRETCH_COLORS,
  STRETCH_LABELS,
  RUN_PART_LABELS,
  type PartStats,
  type RunPartKind,
  type RunParts,
} from '@/lib/runParts'
import type { Activity, RunRecord, StoredPoint } from '@/lib/db/runRepository'
import { pauseList, type PauseRow } from '@/lib/runPauses'
import { recordingGap } from '@/lib/lostRecording'
import { paceChart, type PaceChartData } from '@/lib/stepPace'
import { paceUnit, setPaceUnit } from '@/lib/settings'

const run = useRunStore()
const route = useRoute()
const router = useRouter()

type Load = { state: 'loading' } | { state: 'missing' } | { state: 'error' } | { state: 'ready' }
const load = ref<Load>({ state: 'loading' })
const record = ref<RunRecord | null>(null)
const points = ref<StoredPoint[]>([])
const summary = ref<RunSummary | null>(null)
// The parts of a session run (#152) and the one picked; a free run has only the full record
const runParts = ref<RunParts>({ parts: [], stretches: [] })
const picked = ref<RunPartKind>('full')
const part = computed(
  () => runParts.value.parts.find((p) => p.kind === picked.value) ?? runParts.value.parts[0],
)
// Full record: the summary's numbers as before; a part: its own (time from its step bounds)
const stats = computed<PartStats | null>(() =>
  !part.value || part.value.kind === 'full' ? summary.value : partStats(part.value),
)
const splits = computed(() => (part.value ? buildSplits(part.value.segments) : []))
const canExport = computed(
  () => !part.value || part.value.kind === 'full' || partHasRoute(part.value),
)
// Pace or speed (#218): a tap on either stat switches both and the splits, for every run
const showSpeed = computed(() => paceUnit.value === 'speed')
const paceStats = computed(() => {
  if (!stats.value) return []
  const { avgPaceSecPerKm, movingPaceSecPerKm } = stats.value
  return [
    { name: 'Avg', secPerKm: avgPaceSecPerKm },
    { name: 'Moving', secPerKm: movingPaceSecPerKm },
  ].map(({ name, secPerKm }) => ({
    name,
    value: showSpeed.value ? formatSpeed(secPerKm) : formatPace(secPerKm),
    label: showSpeed.value ? `${name} speed (km/h)` : `${name} pace (min/km)`,
  }))
})
const formatSplitPace = (secPerKm: number | null) =>
  showSpeed.value ? `${formatSpeed(secPerKm)} km/h` : `${formatPace(secPerKm)} /km`

function togglePaceUnit() {
  setPaceUnit(showSpeed.value ? 'pace' : 'speed')
}

// The legend lists only the colours on the map
const legend = computed(() => [...new Set(runParts.value.stretches.map((s) => s.kind))])
// Pace per step or per km (#67), always of the whole run; null when there is too little to draw
const pace = ref<PaceChartData | null>(null)
// Auto-pauses (#154): the list, their total, and the one shown on the map
const pauses = ref<{ rows: PauseRow[]; totalMs: number }>({ rows: [], totalMs: 0 })
const selectedPause = ref<number | null>(null)
// The step shown on the map and in the pace chart (#282), by its position
const selectedStep = ref<number | null>(null)
// The picked step in words under the map, since its chart is further down; null without a step chart
const stepLine = computed(() => {
  if (pace.value?.per !== 'step' || runParts.value.stretches.length === 0) return null
  const mark = (pace.value.allSteps ?? pace.value.marks).find((m) => m.id === selectedStep.value)
  if (!mark) return 'Tap a segment to see its pace'
  return mark.paceSecPerKm === null
    ? mark.name
    : `${mark.name} · ${formatSplitPace(mark.paceSecPerKm)}`
})
const mapBox = ref<HTMLElement | null>(null)

/** Show a pause (tap again to let go); bring the map into view when the list is further down */
function selectPause(position: number) {
  selectedPause.value = selectedPause.value === position ? null : position
  if (selectedPause.value !== null)
    mapBox.value?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' })
}

/** A tap on the map: show a step, or let go with a second tap or one beside the route */
function selectStep(step: number | null) {
  selectedStep.value = selectedStep.value === step ? null : step
}

const exporting = ref(false)
const exportFailed = ref(false)
const summaryOpen = ref(false)
const confirming = ref(false)
const deleting = ref(false)
const deleteError = ref<string | null>(null)

const editing = ref(false)
const draft = ref('')
const saving = ref(false)
const renameFailed = ref(false)
const nameInput = ref<HTMLInputElement | null>(null)

const id = computed(() => String(route.params.id))

// Recording stopped early because the app was killed (#81): when, until when, and where
const gap = computed(() =>
  record.value
    ? recordingGap(record.value.recordingLostAt, toSegments(points.value, record.value.segment))
    : null,
)
// A gap within one minute shows seconds, so it doesn't read "from 10:50 to 10:50"
const gapTimes = computed(() =>
  gap.value?.to != null ? formatClockSpan(gap.value.from, gap.value.to) : ['', ''],
)

async function loadRun() {
  load.value = { state: 'loading' }
  try {
    const found = await run.getRun(id.value)
    if (!found) {
      load.value = { state: 'missing' }
      return
    }
    const stored = await run.loadPoints(id.value)
    // A run's pauses are extra: if they cannot be read the run still shows, without them
    const storedPauses = await run.loadPauses(id.value).catch((err: unknown) => {
      console.warn('[db] could not load pauses', err)
      return []
    })
    // Steps too (#152): without them the run shows as a free run, with only the full record
    const steps = await run.loadRunSteps(id.value).catch((err: unknown) => {
      console.warn('[db] could not load run steps', err)
      return []
    })
    pauses.value = pauseList(storedPauses)
    selectedPause.value = null
    selectedStep.value = null
    record.value = found
    points.value = stored
    summary.value = buildRunSummary(found, stored)
    const segments = toSegments(stored, found.segment)
    runParts.value = buildRunParts(found, segments, steps)
    pace.value = paceChart(steps, summary.value, buildSplits(segments))
    picked.value = 'full'
    load.value = { state: 'ready' }
  } catch (err) {
    console.warn('[db] could not load run', err)
    load.value = { state: 'error' }
  }
}

async function startRename() {
  if (!record.value) return
  draft.value = record.value.name ?? ''
  renameFailed.value = false
  editing.value = true
  await nextTick()
  nameInput.value?.focus()
}

function cancelRename() {
  if (saving.value) return
  editing.value = false
}

async function onSaveName() {
  if (saving.value || !record.value) return
  saving.value = true
  renameFailed.value = false
  try {
    record.value.name = await run.renameRun(id.value, draft.value)
    editing.value = false
  } catch (err) {
    console.warn('[db] could not rename run', err)
    renameFailed.value = true
  } finally {
    saving.value = false
  }
}

// A line under the title: the date of a named run, and "Imported" (#228)
const hasNote = computed(() => Boolean(record.value?.name) || record.value?.source === 'gpx')

// Run or bike ride (#258): a tap on the other icon saves at once
const ACTIVITIES: { value: Activity; label: string }[] = [
  { value: 'run', label: 'Running' },
  { value: 'ride', label: 'Cycling' },
]
const savingActivity = ref(false)
const activityFailed = ref(false)

async function chooseActivity(activity: Activity) {
  if (savingActivity.value || !record.value || activity === (record.value.activity ?? 'run')) return
  savingActivity.value = true
  activityFailed.value = false
  try {
    await run.setActivity(id.value, activity)
    if (activity === 'run') delete record.value.activity
    else record.value.activity = activity
  } catch (err) {
    console.warn('[db] could not change the activity', err)
    activityFailed.value = true
  } finally {
    savingActivity.value = false
  }
}

// Test run (#249): saved at once, and undone with the same icon
const marking = ref(false)
const markFailed = ref(false)

async function toggleTest() {
  if (marking.value || !record.value) return
  marking.value = true
  markFailed.value = false
  const test = !record.value.test
  try {
    await run.setTestRun(id.value, test)
    if (test) record.value.test = true
    else delete record.value.test
  } catch (err) {
    console.warn('[db] could not mark the run', err)
    markFailed.value = true
  } finally {
    marking.value = false
  }
}

// ‹ and Android back go back to History or the routes map; right after Stop there is nothing
// useful behind, so to the Run tab. Android back closes the editor or the dialog first.
const goBack = useLeaveScreen(() => ({ name: 'run' }))
useBackInterceptor(editing, cancelRename)
useBackInterceptor(confirming, () => {
  if (!deleting.value) confirming.value = false
})

async function onExport() {
  if (exporting.value || !record.value || !part.value) return
  exporting.value = true
  exportFailed.value = false
  try {
    const { startedAt } = record.value
    const { kind, segments } = part.value
    await shareGpx(gpxFileName(startedAt, kind), buildGpx(startedAt, segments, kind))
  } catch (err) {
    console.warn('GPX export failed', err)
    exportFailed.value = true
  } finally {
    exporting.value = false
  }
}

async function onDelete() {
  if (deleting.value) return
  deleting.value = true
  deleteError.value = null
  try {
    await run.deleteRun(id.value)
    confirming.value = false
    await router.replace({ name: 'history' })
  } catch (err) {
    console.warn('[db] could not delete run', err)
    deleteError.value = 'Could not delete the run'
  } finally {
    deleting.value = false
  }
}

onMounted(loadRun)
</script>

<template>
  <main class="summary">
    <header class="bar">
      <button class="back" @click="goBack()">‹ Back</button>
      <button v-if="record && !editing" class="back" @click="startRename()">Rename</button>
    </header>

    <p v-if="load.state === 'loading'" class="message">Loading…</p>

    <section v-else-if="load.state === 'missing'" class="message">
      <p>Run not found</p>
      <button class="btn btn--secondary" @click="router.replace({ name: 'history' })">
        Back to History
      </button>
    </section>

    <section v-else-if="load.state === 'error'" class="message">
      <p>Could not load the run</p>
      <button class="btn btn--secondary" @click="loadRun()">Retry</button>
    </section>

    <template v-else-if="summary && record">
      <form v-if="editing" class="rename" @submit.prevent="onSaveName()">
        <input
          ref="nameInput"
          v-model="draft"
          class="rename__input"
          type="text"
          aria-label="Run name"
          placeholder="Name this run"
          :maxlength="MAX_RUN_NAME_LENGTH"
          :disabled="saving"
        />
        <div class="rename__actions">
          <button
            type="button"
            class="btn btn--secondary"
            :disabled="saving"
            @click="cancelRename()"
          >
            Cancel
          </button>
          <button type="submit" class="btn btn--primary" :disabled="saving">Save</button>
        </div>
        <p v-if="renameFailed" class="notice" role="alert">Could not save the name.</p>
      </form>
      <div v-else class="title">
        <!-- The test run tag goes next to the date, which is the title of a run without a name -->
        <div class="title__line">
          <h1 class="title__name">{{ runTitle(record) }}</h1>
          <TestRunTag v-if="record.test && !hasNote" />
        </div>
        <p v-if="hasNote" class="title__when">
          <template v-if="record.name">
            {{ formatRunDate(record.startedAt) }} · {{ formatClock(record.startedAt) }}
          </template>
          <template v-if="record.name && record.source === 'gpx'"> · </template>
          <template v-if="record.source === 'gpx'">Imported</template>
          <TestRunTag v-if="record.test" class="title__test" />
        </p>
      </div>

      <div class="marks">
        <div class="marks__activity" role="group" aria-label="Activity">
          <button
            v-for="a in ACTIVITIES"
            :key="a.value"
            class="marks__btn"
            :aria-label="a.label"
            :aria-pressed="(record.activity ?? 'run') === a.value"
            :disabled="savingActivity"
            @click="chooseActivity(a.value)"
          >
            <ActivityIcon :activity="a.value" />
          </button>
        </div>
        <button
          class="marks__btn"
          aria-label="Test run"
          :aria-pressed="record.test === true"
          :disabled="marking"
          @click="toggleTest()"
        >
          <svg class="marks__flask" viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M9 3h6M10 3v6L4.8 18.2A1.9 1.9 0 0 0 6.5 21h11a1.9 1.9 0 0 0 1.7-2.8L14 9V3M7.5 14.5h9"
            />
          </svg>
        </button>
      </div>
      <p v-if="activityFailed" class="notice" role="alert">Could not change the activity.</p>
      <p v-if="markFailed" class="notice" role="alert">Could not change the test run mark.</p>

      <p v-if="gap" class="notice" role="note">
        <template v-if="gap.to === null">
          Recording stopped at {{ formatClock(gap.from) }}: the app was closed.
        </template>
        <template v-else>
          No recording from {{ gapTimes[0] }} to {{ gapTimes[1] }}: the app was closed.
        </template>
      </p>

      <RunPartPicker
        v-if="runParts.parts.length > 1"
        :parts="runParts.parts.map((p) => p.kind)"
        :picked="picked"
        @pick="picked = $event"
      />

      <div ref="mapBox">
        <RouteMap
          :route="summary"
          :pauses="pauses.rows"
          :selected="selectedPause"
          :lost-spot="gap?.spot ?? null"
          :stretches="runParts.stretches"
          :part="picked"
          :step="selectedStep"
          @select-pause="selectPause"
          @select-step="selectStep"
        />
      </div>
      <!-- Always there, so picking in the chart doesn't move the page under the finger -->
      <p
        v-if="stepLine"
        class="step-line"
        :class="{ 'step-line--picked': selectedStep !== null }"
        role="status"
      >
        {{ stepLine }}
      </p>
      <ul v-if="legend.length > 0" class="legend" aria-label="Map colours">
        <li v-for="kind in legend" :key="kind" class="legend__item">
          <span
            class="legend__dot"
            :style="{ background: STRETCH_COLORS[kind] }"
            aria-hidden="true"
          />{{ STRETCH_LABELS[kind] }}
        </li>
      </ul>

      <section v-if="stats" class="stats">
        <div class="stat">
          <span class="stat__value">{{ formatDistanceKm(stats.distanceM) }}</span>
          <span class="stat__label">Distance (km)</span>
        </div>
        <div class="stat">
          <span class="stat__value">{{ formatDuration(stats.elapsedMs) }}</span>
          <span class="stat__label">Time</span>
        </div>
        <div class="stat">
          <span class="stat__value">{{ formatDuration(stats.movingMs) }}</span>
          <span class="stat__label">Moving time</span>
        </div>
        <button
          v-for="p in paceStats"
          :key="p.name"
          type="button"
          class="stat stat--button"
          :aria-label="`${p.label}: ${p.value}. Show ${showSpeed ? 'pace' : 'speed'}`"
          @click="togglePaceUnit()"
        >
          <span class="stat__value">{{ p.value }}</span>
          <span class="stat__label">{{ p.label }}</span>
        </button>
      </section>

      <RunSessionLink
        :run-id="record.id"
        :session-id="record.sessionId"
        :test="record.test === true"
        :elapsed-ms="summary.elapsedMs"
        :distance-m="summary.distanceM"
        @linked="record.sessionId = $event"
      />

      <!-- Only steps are on the map too; a chart per km keeps its own pick -->
      <PaceChart v-if="pace?.per === 'step'" v-model="selectedStep" :chart="pace" />
      <PaceChart v-else-if="pace" :chart="pace" />

      <section v-if="splits.length > 0" class="splits" aria-label="Splits">
        <h2 class="splits__heading">Splits</h2>
        <ol class="splits__list">
          <li v-for="split in splits" :key="split.km" class="split">
            <span class="split__km">
              {{ split.partial ? formatDistanceKm(split.distanceM) : split.km }} km
            </span>
            <span class="split__pace">{{ formatSplitPace(split.paceSecPerKm) }}</span>
            <span class="split__time">{{ formatDuration(split.durationMs) }}</span>
          </li>
        </ol>
      </section>

      <section v-if="pauses.rows.length > 0" class="splits" aria-label="Auto-pauses">
        <h2 class="splits__heading">Auto-pauses</h2>
        <p class="pauses__total">
          {{ pauses.rows.length }} · {{ formatDuration(pauses.totalMs) }} not counted
        </p>
        <ol class="splits__list">
          <li v-for="(pause, i) in pauses.rows" :key="pause.position">
            <button
              class="split pause"
              :aria-pressed="selectedPause === pause.position"
              @click="selectPause(pause.position)"
            >
              <span class="pause__dot" aria-hidden="true" />
              <span>{{ i + 1 }} · {{ formatClock(pause.startedAt) }}</span>
              <span class="split__time">{{ formatDuration(pause.durationMs) }}</span>
            </button>
          </li>
        </ol>
      </section>

      <p v-if="exportFailed" class="notice" role="alert">Could not export the run.</p>

      <section class="actions">
        <button class="btn btn--secondary" :disabled="exporting || !canExport" @click="onExport()">
          Export GPX
          <span v-if="part && part.kind !== 'full'" class="btn__sub">{{
            RUN_PART_LABELS[part.kind]
          }}</span>
        </button>
        <!-- Always the whole run, whatever part is picked (#302) -->
        <button class="btn btn--secondary" aria-haspopup="dialog" @click="summaryOpen = true">
          Export summary
        </button>
        <button class="btn btn--danger" @click="confirming = true">Delete</button>
      </section>
    </template>

    <ExportSummarySheet
      v-if="summaryOpen && record"
      :runs="[record]"
      @close="summaryOpen = false"
    />

    <ConfirmDialog
      v-if="confirming"
      title="Delete this run?"
      :busy="deleting"
      :error="deleteError"
      @keep="confirming = false"
      @confirm="onDelete()"
    >
      Its GPS track is deleted too. This cannot be undone.
    </ConfirmDialog>
  </main>
</template>

<style scoped>
.summary {
  box-sizing: border-box;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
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
  padding: env(safe-area-inset-top) 0.5rem 0;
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

.title {
  padding: 0.5rem 1.5rem 1rem;
}

.title__line {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.title__line .test-tag {
  flex: none;
}

.title__name {
  margin: 0;
  overflow: hidden;
  font-size: 1.4rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.title__when {
  margin: 0.25rem 0 0;
  color: #9aa5b1;
}

.title__test {
  margin-left: 0.5rem;
}

/* What the run was, a divider, and the test run mark (#249), which is a separate choice */
.marks {
  display: flex;
  padding: 0 1.5rem 1rem;
}

.marks__activity {
  display: flex;
  gap: 0.5rem;
  margin-right: 1rem;
  padding-right: 1rem;
  border-right: 2px solid #3b4652;
}

.marks__flask {
  width: 1.4em;
  height: 1.4em;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.marks__btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 4.5rem;
  min-height: 3rem;
  border: 2px solid #3b4652;
  border-radius: 1rem;
  background: none;
  color: #9aa5b1;
  font-size: 1.3rem;
}

/* Filled as well as brighter, so the choice doesn't hang on colour alone */
.marks__btn[aria-pressed='true'] {
  border-color: #f4f6f8;
  background: #3b4652;
  color: #fff;
}

.rename {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  padding: 0.5rem 1.5rem 1rem;
}

.rename__input {
  box-sizing: border-box;
  width: 100%;
  min-height: 3.5rem;
  padding: 0 1rem;
  border: 2px solid #3b4652;
  border-radius: 1rem;
  background: #1a2027;
  color: #f4f6f8;
  font-size: 1.1rem;
}

.rename__actions {
  display: flex;
  gap: 1rem;
}

.rename .notice {
  margin: 0;
}

.splits {
  padding: 0 1.5rem 1.5rem;
}

.step-line {
  margin: 0;
  padding: 0.75rem 1.5rem 0;
  color: #9aa5b1;
  font-variant-numeric: tabular-nums;
}

.step-line--picked {
  color: #f4f6f8;
  font-weight: 700;
}

.legend {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 1rem;
  margin: 0;
  padding: 0.5rem 1.5rem 0;
  list-style: none;
  font-size: 0.85rem;
  color: #9aa5b1;
}

.legend__dot {
  display: inline-block;
  width: 0.7rem;
  height: 0.7rem;
  margin-right: 0.35rem;
  border-radius: 50%;
}

.btn__sub {
  display: block;
  font-size: 0.85rem;
  font-weight: 400;
  color: #c9d1d9;
}

.splits__heading {
  margin: 0 0 0.5rem;
  font-size: 0.85rem;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: #9aa5b1;
}

.splits__list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.split {
  display: grid;
  grid-template-columns: 1fr auto auto;
  gap: 1rem;
  padding: 0.75rem 0;
  border-bottom: 1px solid #2a323b;
  font-size: 1.1rem;
  font-variant-numeric: tabular-nums;
}

.pauses__total {
  margin: 0 0 0.5rem;
  color: #9aa5b1;
}

/* A pause row is a button: tapping it shows the pause on the map */
.pause {
  box-sizing: border-box;
  width: 100%;
  min-height: 3rem;
  grid-template-columns: auto 1fr auto;
  align-items: center;
  border-top: 0;
  border-right: 0;
  border-left: 0;
  background: none;
  color: inherit;
  font-family: inherit;
  text-align: left;
}

.pause[aria-pressed='true'] {
  background: #2a323b;
}

.pause__dot {
  width: 0.9rem;
  height: 0.9rem;
  border: 2px solid #ffffff;
  border-radius: 50%;
  background: #ff7a1a;
}

.split__time {
  min-width: 3.5rem;
  text-align: right;
  color: #9aa5b1;
}

.message {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1rem;
  margin: 3rem 1.5rem;
  color: #9aa5b1;
  font-size: 1.1rem;
}

.message p {
  margin: 0;
}

.stats {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 1.5rem 0.75rem;
  /* Narrower side padding than the rest of the screen: three columns need the width at 360 px */
  padding: 1.5rem 1rem;
  text-align: center;
}

.stat {
  display: flex;
  flex-direction: column;
  align-items: center;
}

/* Average and moving pace: a tap switches to km/h and back (#218); looks like the other stats */
.stat--button {
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
}

.stat__value {
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  line-height: 1;
  /* Three columns: a column is about 101 px at 360 px, and the widest value is an hour-long
     time like "1:02:05", so the size has to leave that room with a little to spare */
  font-size: clamp(1.5rem, 7.5vw, 2rem);
}

.stat__label {
  margin-top: 0.4rem;
  font-size: 0.85rem;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: #9aa5b1;
}

.notice {
  margin: 0 1.5rem 1rem;
  padding: 1rem;
  border-radius: 1rem;
  background: #5c3a12;
  color: #ffe2b8;
}

.actions {
  display: flex;
  gap: 1rem;
  padding: 0 1.5rem 1.5rem;
}

.btn {
  flex: 1;
  min-height: 3.5rem;
  border: 0;
  border-radius: 1rem;
  font-size: 1.1rem;
  font-weight: 700;
  color: #fff;
}

.btn--secondary {
  background: #3b4652;
}

.btn--primary {
  background: #2f7de1;
}

.btn--danger {
  background: #d64545;
}

.btn:disabled {
  opacity: 0.6;
}
</style>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter, type RouteLocationRaw } from 'vue-router'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import PeriodStrip from '@/components/PeriodStrip.vue'
import RunShapeBar from '@/components/RunShapeBar.vue'
import SessionPicker, { type PickerSuggestion } from '@/components/SessionPicker.vue'
import { useBackInterceptor } from '@/composables/useBackButton'
import { useLeaveScreen } from '@/composables/useLeaveScreen'
import type { RunRecord } from '@/lib/db/runRepository'
import { formatClock, formatDistanceKm, formatDuration, formatRunDate } from '@/lib/format'
import {
  fitSessions,
  goodFit,
  linkRows,
  suggestions,
  type Fits,
  type LinkRow,
  type LinkSession,
  type Suggestion,
} from '@/lib/linkRuns'
import {
  clampPeriod,
  inPeriod,
  monthRange,
  periodLabel,
  samePeriod,
  type Period,
} from '@/lib/runPeriod'
import { planShape, runShape, type FitLabel, type Shape } from '@/lib/runShape'
import { toSegments } from '@/lib/runSummary'
import {
  sessionTitle,
  type ProgramSession,
  type SessionStep,
  type TrainingProgram,
} from '@/lib/training'
import { useRunStore } from '@/stores/run'
import { useTrainingStore } from '@/stores/training'

/**
 * Link runs without a session to the sessions of a program (#230). Every run offers the next
 * session in date order and the one whose run/walk pattern fits best; only a good fit is filled
 * in beforehand, and nothing is stored until "Link runs" is tapped.
 */
const route = useRoute()
const router = useRouter()
const training = useTrainingStore()
const run = useRunStore()
const id = computed(() => route.params.id as string)

const FIT_LABELS: Record<FitLabel, string> = { good: 'Good', close: 'Close', weak: 'Weak' }
/** Pattern suggestions in a row, and in the picker */
const ROW_PATTERNS = 1
const PICKER_PATTERNS = 3
/** Runs whose pattern is read before the screen gets to paint */
const BATCH = 4

const state = ref<'loading' | 'ready' | 'missing' | 'error'>('loading')
const program = ref<TrainingProgram | null>(null)
/** The sessions that can be run, in program order */
const sessions = shallowRef<ProgramSession[]>([])
const steps = shallowRef<ReadonlyMap<string, SessionStep[]>>(new Map())
/** Every finished run, oldest first */
const finished = shallowRef<RunRecord[]>([])
/** The pattern of a run and how the sessions fit it; null when it has none, missing while unread */
const shapes = shallowRef<ReadonlyMap<string, Shape | null>>(new Map())
const fits = shallowRef<ReadonlyMap<string, Fits | null>>(new Map())
/** Run id to session id: chosen here, not stored yet */
const choices = shallowRef<ReadonlyMap<string, string>>(new Map())
/** Runs the user decided on, so a pattern read later fills nothing in over that */
const decided = new Set<string>()
/** Choices the user made and did not store: leaving asks first */
const unsaved = ref(false)

const linkSessions = computed<LinkSession[]>(() =>
  sessions.value.map((s) => ({ id: s.id, shape: planShape(steps.value.get(s.id) ?? []) })),
)
const unlinked = computed(() => finished.value.filter((r) => r.sessionId === null))

// The period is this screen's own: it starts at all runs and leaves History's as it is
const range = computed(() =>
  monthRange(
    unlinked.value.map((r) => r.startedAt),
    0,
  ),
)
const pickedPeriod = ref<Period | null>(null)
// Clamped: linking the last runs at an end makes the range shorter
const period = computed(
  () => range.value && clampPeriod(pickedPeriod.value ?? range.value, range.value),
)
const isAll = computed(() => !range.value || !period.value || samePeriod(period.value, range.value))

const runsById = computed(() => new Map(finished.value.map((r) => [r.id, r])))
const rows = computed(() => linkRows(finished.value, linkSessions.value, choices.value, fits.value))
const shownRows = computed(() =>
  rows.value.filter(
    (row) =>
      period.value !== null && inPeriod(runsById.value.get(row.runId)!.startedAt, period.value),
  ),
)
const links = computed(() =>
  shownRows.value.flatMap((row) =>
    row.chosen === null ? [] : [{ runId: row.runId, sessionId: row.chosen }],
  ),
)

/** "W3 S2", numbered within the week as on the heatmap, and the session's name */
const names = computed(() => {
  const perWeek = new Map<number, number>()
  return new Map(
    sessions.value.map((s) => {
      const n = (perWeek.get(s.week) ?? 0) + 1
      perWeek.set(s.week, n)
      const title = sessionTitle(s, steps.value.get(s.id) ?? [])
      return [s.id, { place: `W${s.week} S${n}`, title }] as const
    }),
  )
})

const dateOf = (runId: string) => formatRunDate(runsById.value.get(runId)!.startedAt)
const rowTitle = (runId: string) =>
  `${dateOf(runId)} · ${formatClock(runsById.value.get(runId)!.startedAt)}`
function rowDetail(runId: string) {
  const r = runsById.value.get(runId)!
  return `${formatDuration(r.elapsedMs)} · ${formatDistanceKm(r.distanceM)} km`
}

const rowSuggestions = (row: LinkRow) => suggestions(row, fits.value.get(row.runId), ROW_PATTERNS)
function suggestionLabel(s: Suggestion): string {
  if (!s.next) return `Pattern · ${FIT_LABELS[s.fit!].toLowerCase()}`
  return s.fit === null ? 'Next in order' : `Next · ${FIT_LABELS[s.fit].toLowerCase()} pattern`
}
/** How the pattern fits the chosen session, whichever way it was chosen */
function chosenFit(row: LinkRow): string | null {
  const own = suggestions({ ...row, next: row.chosen }, fits.value.get(row.runId), 0)[0]
  return own?.fit ? `${FIT_LABELS[own.fit]} pattern fit` : null
}

async function load() {
  state.value = 'loading'
  try {
    const found = await training.getProgram(id.value)
    if (!found) {
      state.value = 'missing'
      return
    }
    program.value = found
    const all = await training.listSessions(id.value)
    sessions.value = all
      .filter((s) => s.type !== 'rest')
      .sort((a, b) => a.week - b.week || a.position - b.position)
    steps.value = await training.loadProgramSteps(id.value)
    finished.value = (await run.listFinished()).reverse()
    state.value = 'ready'
  } catch (err) {
    console.warn('[db] could not load the runs to link', err)
    state.value = 'error'
    return
  }
  await readShapes()
}

let gone = false
onBeforeUnmount(() => (gone = true))

/** Reads the pattern of every run without a session, oldest first, so good fits fill in in order */
async function readShapes() {
  const todo = unlinked.value.map((r) => r.id)
  for (let i = 0; i < todo.length; i += BATCH) {
    const read = new Map(shapes.value)
    const fitted = new Map(fits.value)
    const batch = todo.slice(i, i + BATCH)
    for (const runId of batch) {
      let shape: Shape | null = null
      try {
        const last = runsById.value.get(runId)?.segment ?? 0
        shape = runShape(toSegments(await run.loadPoints(runId), last))
      } catch (err) {
        console.warn('[db] could not read the pattern of run', runId, err)
      }
      if (gone) return
      read.set(runId, shape)
      fitted.set(runId, shape && fitSessions(shape, linkSessions.value))
    }
    shapes.value = read
    fits.value = fitted
    for (const runId of batch) {
      const row = rows.value.find((r) => r.runId === runId)
      const good = row && goodFit(row, fitted.get(runId), linkSessions.value)
      if (good && !decided.has(runId)) setChoice(runId, good)
    }
    // Let the screen paint between batches
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

function setChoice(runId: string, sessionId: string | null) {
  const next = new Map(choices.value)
  if (sessionId === null) next.delete(runId)
  else next.set(runId, sessionId)
  choices.value = next
}

function choose(runId: string, sessionId: string | null) {
  if (busy.value) return
  decided.add(runId)
  unsaved.value = true
  message.value = null
  setChoice(runId, sessionId)
}

// The picker, for any session of the program
const pickingId = ref<string | null>(null)
const pickingRow = computed(() => rows.value.find((r) => r.runId === pickingId.value) ?? null)
const pickerSuggestions = computed<PickerSuggestion[]>(() => {
  const row = pickingRow.value
  if (!row) return []
  return suggestions(row, fits.value.get(row.runId), PICKER_PATTERNS).map((s) => ({
    sessionId: s.sessionId,
    mark: [s.next ? 'Next' : null, s.fit && FIT_LABELS[s.fit]].filter(Boolean).join(' · '),
    shape: linkSessions.value.find((l) => l.id === s.sessionId)?.shape ?? null,
  }))
})
function onPick(sessionId: string | null) {
  if (pickingId.value !== null) choose(pickingId.value, sessionId)
  pickingId.value = null
}

// Storing the choices
const busy = ref(false)
const done = ref(0)
const message = ref<{ text: string; failed: boolean } | null>(null)
const linkLabel = computed(() => {
  const n = links.value.length
  if (busy.value) return `Linking ${Math.min(done.value + 1, n)} of ${n}…`
  if (n === 0) return 'Choose a session to link'
  return n === 1 ? 'Link 1 run' : `Link ${n} runs`
})

async function link() {
  if (busy.value || links.value.length === 0) return
  busy.value = true
  done.value = 0
  message.value = null
  const wanted = links.value
  const linked = new Set(await run.linkRuns(wanted, (n) => (done.value = n)))
  const sessionOf = new Map(wanted.map((l) => [l.runId, l.sessionId]))
  finished.value = finished.value.map((r) =>
    linked.has(r.id) ? { ...r, sessionId: sessionOf.get(r.id)! } : r,
  )
  choices.value = new Map([...choices.value].filter(([runId]) => !linked.has(runId)))
  if (choices.value.size === 0) unsaved.value = false
  const all = linked.size === wanted.length
  const runs = wanted.length === 1 ? '1 run' : `${wanted.length} runs`
  message.value = {
    text: all
      ? `Linked ${runs}`
      : `Linked ${linked.size} of ${runs}. The others are still here; try again.`,
    failed: !all,
  }
  busy.value = false
}

// Leaving with choices that are not stored asks first, also from the tab bar
const confirming = ref(false)
let target: RouteLocationRaw | null = null
const leave = useLeaveScreen(() => ({ name: 'program', params: { id: id.value } }), busy)

function goBack() {
  if (busy.value) return
  if (unsaved.value) {
    target = null
    confirming.value = true
  } else leave()
}
useBackInterceptor(unsaved, goBack)
useBackInterceptor(confirming, () => (confirming.value = false))

onBeforeRouteLeave((to) => {
  if (busy.value) return false
  if (!unsaved.value) return true
  target = to.fullPath
  confirming.value = true
  return false
})

function leaveAnyway() {
  confirming.value = false
  unsaved.value = false
  if (target === null) leave()
  else void router.replace(target)
}

const leaveText = computed(() =>
  choices.value.size === 1
    ? 'Your 1 choice is lost.'
    : `Your ${choices.value.size} choices are lost.`,
)

onMounted(load)
</script>

<template>
  <main class="page link-runs">
    <header class="bar">
      <button class="back" :disabled="busy" @click="goBack()">‹ Back</button>
    </header>

    <p v-if="state === 'loading'" class="message">Loading…</p>

    <section v-else-if="state === 'missing'" class="message">
      <p>This program no longer exists</p>
      <button class="btn" @click="router.replace({ name: 'training' })">Back to Training</button>
    </section>

    <section v-else-if="state === 'error'" class="message">
      <p>Could not load the runs</p>
      <button class="btn" @click="load()">Retry</button>
    </section>

    <template v-else>
      <h1 class="title">Link runs</h1>
      <p class="message">{{ program?.name }}</p>

      <fieldset v-if="range && period && range.from !== range.to" class="strip" :disabled="busy">
        <PeriodStrip
          :range="range"
          :period="period"
          is-default
          :is-all="isAll"
          @change="pickedPeriod = $event"
          @all="pickedPeriod = null"
        />
      </fieldset>

      <p
        v-if="message"
        class="notice"
        :class="{ 'notice--ok': !message.failed }"
        :role="message.failed ? 'alert' : 'status'"
      >
        {{ message.text }}
      </p>

      <p v-if="unlinked.length === 0" class="message">Every run has a session.</p>
      <section v-else-if="shownRows.length === 0 && period" class="message">
        <p>No runs without a session in {{ periodLabel(period) }}</p>
        <button class="btn" @click="pickedPeriod = null">Show all time</button>
      </section>

      <template v-else>
        <p class="message legend">
          {{ shownRows.length }} {{ shownRows.length === 1 ? 'run' : 'runs' }} without a session
          <span class="legend__keys" aria-hidden="true">
            <span class="legend__key legend__key--run" /> run <span class="legend__key" /> walk
          </span>
        </p>

        <ul class="list">
          <li v-for="row in shownRows" :key="row.runId" class="run" :data-run="row.runId">
            <span class="run__title">{{ rowTitle(row.runId) }}</span>
            <span class="run__detail">{{ rowDetail(row.runId) }}</span>
            <span class="run__shape">
              <RunShapeBar v-if="shapes.get(row.runId)" :shape="shapes.get(row.runId)!" />
              <template v-else>{{
                shapes.has(row.runId) ? 'No run/walk pattern' : 'Reading the pattern…'
              }}</template>
            </span>

            <div v-if="row.chosen !== null" class="run__choice">
              <button
                class="pick pick--chosen"
                :disabled="busy"
                :aria-label="`Change the session, now ${names.get(row.chosen)!.place}`"
                @click="pickingId = row.runId"
              >
                <span class="pick__place">✓ {{ names.get(row.chosen)!.place }}</span>
                <span class="pick__title">{{ names.get(row.chosen)!.title }}</span>
                <span v-if="chosenFit(row)" class="pick__why">{{ chosenFit(row) }}</span>
              </button>
            </div>
            <div v-else class="run__choice">
              <button
                v-for="s in rowSuggestions(row)"
                :key="s.sessionId"
                class="pick"
                :disabled="busy"
                @click="choose(row.runId, s.sessionId)"
              >
                <span class="pick__why">{{ suggestionLabel(s) }}</span>
                <span class="pick__place">{{ names.get(s.sessionId)!.place }}</span>
                <span class="pick__title">{{ names.get(s.sessionId)!.title }}</span>
              </button>
              <button class="pick pick--other" :disabled="busy" @click="pickingId = row.runId">
                Other session…
              </button>
            </div>
          </li>
        </ul>

        <div class="footer">
          <button
            class="btn btn--primary footer__btn"
            :disabled="busy || links.length === 0"
            @click="link()"
          >
            {{ linkLabel }}
          </button>
        </div>
      </template>
    </template>

    <SessionPicker
      v-if="pickingRow"
      :title="`Session for ${dateOf(pickingRow.runId)}`"
      :only-program-id="id"
      :selected-id="pickingRow.chosen"
      :suggestions="pickerSuggestions"
      :run-shape="shapes.get(pickingRow.runId) ?? null"
      :clear-label="pickingRow.chosen === null ? undefined : `Don't link this run`"
      @pick="onPick($event)"
      @clear="onPick(null)"
      @close="pickingId = null"
    />

    <ConfirmDialog
      v-if="confirming"
      title="Leave without linking?"
      confirm-label="Leave"
      keep-label="Stay"
      @keep="confirming = false"
      @confirm="leaveAnyway()"
    >
      {{ leaveText }}
    </ConfirmDialog>
  </main>
</template>

<style scoped src="./training.css"></style>

<style scoped>
/* The footer sticks to the bottom edge, so the page leaves no gap under it */
.link-runs {
  padding-bottom: 0;
}

.title {
  margin-bottom: 0.25rem;
}

.strip {
  min-width: 0;
  margin: 0 0 0.75rem;
  padding: 0;
  border: 0;
}

.notice--ok {
  background: #1f6b42;
  color: #fff;
}

.legend {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 0.25rem 1rem;
}

.legend__keys {
  display: flex;
  align-items: center;
  gap: 0.35rem;
}

.legend__key {
  width: 0.9rem;
  height: 0.45rem;
  margin-left: 0.5rem;
  background: #6b7783;
}

.legend__key--run {
  height: 0.9rem;
  background: #4c9bff;
}

.list {
  flex-grow: 1;
}

.run {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  padding: 1rem 1.5rem;
  border-top: 1px solid #2a2f36;
}

.run__title {
  font-size: 1.1rem;
  font-weight: 700;
}

.run__detail,
.run__shape {
  color: #9aa5b1;
  font-variant-numeric: tabular-nums;
}

/* As high as the bar from the start, so rows don't jump when it comes in */
.run__shape {
  min-height: 1.5rem;
}

.run__choice {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.5rem;
}

.pick {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 0.1rem;
  min-width: 0;
  min-height: 4.5rem;
  padding: 0.5rem 0.75rem;
  border: 0;
  border-radius: 1rem;
  background: #2a323b;
  color: #f4f6f8;
  font: inherit;
  text-align: left;
}

.pick:disabled {
  opacity: 0.6;
}

.pick__place {
  font-size: 1.1rem;
  font-weight: 700;
}

.pick__title {
  overflow: hidden;
  font-size: 0.9rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pick__why {
  color: #b5bfca;
  font-size: 0.8rem;
}

.pick--chosen {
  grid-column: 1 / -1;
  background: #1f6b42;
}

.pick--chosen .pick__why {
  color: #d5ebdf;
}

.pick--other {
  min-height: 3.5rem;
  background: #1a2027;
  text-align: center;
}

/* After two suggestions, or none, it gets a row of its own */
.pick--other:nth-child(odd) {
  grid-column: 1 / -1;
}

.footer {
  position: sticky;
  bottom: 0;
  padding: 0.75rem 1.5rem;
  border-top: 1px solid #2a2f36;
  background: #101418;
}

.footer__btn {
  width: 100%;
}
</style>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useAppResume } from '@/composables/useAppResume'
import OptionBar from '@/components/OptionBar.vue'
import ToggleSwitch from '@/components/ToggleSwitch.vue'
import { openAppSettings, requestLocationPermission } from '@/lib/gps'
import { askBatteryExemption, ensureNotifications, openBatterySettings } from '@/lib/runPower'
import { getTrackingStatus, type TrackingStatus } from '@/lib/trackingStatus'
import { CUE_DISTANCE_OPTIONS, CUE_TIME_OPTIONS, cueText } from '@/lib/cues'
import {
  autoPause,
  cueConfig,
  mapKeySetting,
  setAutoPause,
  setCueConfig,
  isWalkPace,
  runPeriodDefault,
  setMapKey,
  setRunPeriodDefault,
  setSlowestRunPace,
  setSlowestWalk,
  setStepCoaching,
  slowestRunPace,
  slowestWalk,
  stepCoaching,
  type StepCoaching,
} from '@/lib/settings'
import { SLOWEST_RUN_PACE_OPTIONS } from '@/lib/paceCoach'
import { PERIOD_DEFAULTS, PERIOD_DEFAULT_LABELS } from '@/lib/runPeriod'
import { effectiveWalkFloor, type SlowestWalk, type WalkSuggestion } from '@/lib/walkPace'
import { formatMinSec, parseMinSec } from '@/lib/training'
import { formatDayMonth, formatPace } from '@/lib/format'
import { MAP_KEY_PROVIDER, MAP_KEY_SIGNUP_URL, mapKeySource } from '@/lib/mapStyle'
import { speak } from '@/lib/speech'
import { formatBuildInfo } from '@/lib/buildInfo'
import BackupResult from '@/components/BackupResult.vue'
import { useBackupStore } from '@/stores/backup'
import { useRunStore } from '@/stores/run'

const buildLine = formatBuildInfo(__BUILD_INFO__)

type Tone = 'ok' | 'warn' | 'unknown' | 'info'
interface Row {
  key: string
  title: string
  tone: Tone
  text: string
  hint?: string
  action?: { label: string; run: () => Promise<unknown> }
  /** Quieter button that opens the Android page where the permission can be taken away */
  secondary?: { label: string; run: () => Promise<unknown> }
}

// undefined while loading, null in the browser
const status = ref<TrackingStatus | null | undefined>(undefined)
const busy = ref<string | null>(null)

async function refresh() {
  status.value = await getTrackingStatus()
}

async function act(row: Row, button: { run: () => Promise<unknown> } | undefined) {
  if (!button || busy.value) return
  busy.value = row.key
  try {
    await button.run()
  } catch (err) {
    console.warn('Settings action failed', err)
  } finally {
    busy.value = null
    await refresh()
  }
}

onMounted(refresh)
useAppResume(refresh)

const backup = useBackupStore()

// Map key (#197): the web demo has a keyless map of its own, so it has no field
const demo = import.meta.env.VITE_DEMO === 'true'
const keyDraft = ref(mapKeySetting.value ?? '')
const keySource = computed(() => mapKeySource(mapKeySetting.value))
const keyStatus = computed(
  () =>
    ({
      settings: 'Using your key.',
      build: 'Using the key built into this app.',
      none: 'No key: maps show only the route.',
    })[keySource.value ?? 'none'],
)
const keyChanged = computed(() => keyDraft.value.trim() !== (mapKeySetting.value ?? ''))
// The key shows as dots except while the field is being edited, so a screenshot of Settings
// doesn't give it away and a typo can still be fixed in place. It stays a text field (masked by
// CSS, not type="password") so the phone doesn't offer to save it as a password.
const keyEditing = ref(false)
// The key is set once, so its field stays closed until asked for
const keyOpen = ref(false)

function toggleKey() {
  keyOpen.value = !keyOpen.value
  keyDraft.value = mapKeySetting.value ?? '' // an unsaved key is dropped
}

function saveMapKey() {
  setMapKey(keyDraft.value)
  keyDraft.value = mapKeySetting.value ?? ''
}

function saveAndLeave(event: KeyboardEvent) {
  saveMapKey()
  ;(event.target as HTMLInputElement).blur()
}

function clearMapKey() {
  setMapKey(null)
  keyDraft.value = ''
}
onMounted(backup.countItems)
onMounted(backup.checkDownloads)

function restore(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = '' // the same file can be picked again
  if (file) void backup.restore(file)
}

function importGpx(event: Event) {
  const input = event.target as HTMLInputElement
  // Copied before the input is cleared: clearing empties the list
  const files = Array.from(input.files ?? [])
  input.value = ''
  if (files.length > 0) void backup.importFiles(files)
}

const SAMSUNG_HINT =
  'On Samsung, also add Run Tracker under Settings › Battery › Background usage limits › Never sleeping apps.'

const rows = computed<Row[]>(() => {
  const s = status.value
  const units: Row = {
    key: 'units',
    title: 'Units',
    tone: 'info',
    text: 'Metric (km, min/km)',
  }
  if (s === undefined) return []
  if (s === null) {
    const phoneOnly = (key: string, title: string): Row => ({
      key,
      title,
      tone: 'unknown',
      text: 'Only available on the phone',
    })
    return [
      phoneOnly('location', 'Location'),
      phoneOnly('notifications', 'Notifications'),
      phoneOnly('battery', 'Battery'),
      units,
    ]
  }

  const unknownText = 'Could not check'
  const permissionAction = (allow: () => Promise<unknown>, state: string) =>
    state === 'prompt'
      ? { label: 'Allow', run: allow }
      : { label: 'Open settings', run: openAppSettings }

  const location: Row =
    s.location === 'granted'
      ? {
          key: 'location',
          title: 'Location',
          tone: 'ok',
          text: 'Allowed',
          secondary: { label: 'Revoke', run: openAppSettings },
        }
      : s.location === 'unknown'
        ? {
            key: 'location',
            title: 'Location',
            tone: 'unknown',
            text: unknownText,
          }
        : {
            key: 'location',
            title: 'Location',
            tone: 'warn',
            text: 'Not allowed. Needed to record a run.',
            action: permissionAction(requestLocationPermission, s.location),
          }

  const notifications: Row =
    s.notifications === 'granted'
      ? {
          key: 'notifications',
          title: 'Notifications',
          tone: 'ok',
          text: 'Allowed',
          secondary: { label: 'Revoke', run: openAppSettings },
        }
      : s.notifications === 'unknown'
        ? { key: 'notifications', title: 'Notifications', tone: 'unknown', text: unknownText }
        : {
            key: 'notifications',
            title: 'Notifications',
            tone: 'warn',
            text: 'Not allowed. The run still records, but the “Run in progress” notification is hidden.',
            action: permissionAction(ensureNotifications, s.notifications),
          }

  const battery: Row =
    s.battery === 'exempt'
      ? {
          key: 'battery',
          title: 'Battery',
          tone: 'ok',
          text: 'Unrestricted',
          hint: SAMSUNG_HINT,
          secondary: { label: 'Change', run: openBatterySettings },
        }
      : s.battery === 'unknown'
        ? {
            key: 'battery',
            title: 'Battery',
            tone: 'unknown',
            text: unknownText,
            hint: SAMSUNG_HINT,
          }
        : {
            key: 'battery',
            title: 'Battery',
            tone: 'warn',
            text: 'Restricted. Android may stop a run in the background.',
            hint: SAMSUNG_HINT,
            action: { label: 'Allow', run: askBatteryExemption },
          }

  return [location, notifications, battery, units]
})

const DISTANCE_OPTIONS = CUE_DISTANCE_OPTIONS.map((km) => ({
  value: km,
  label: km === 0 ? 'Off' : `${km} km`,
}))
const TIME_OPTIONS = CUE_TIME_OPTIONS.map((min) => ({
  value: min,
  label: min === 0 ? 'Off' : `${min} min`,
}))
const RUN_PACE_OPTIONS = SLOWEST_RUN_PACE_OPTIONS.map((pace) => ({
  value: pace,
  label: formatPace(pace),
}))
const PERIOD_OPTIONS = PERIOD_DEFAULTS.map((period) => ({
  value: period,
  label: PERIOD_DEFAULT_LABELS[period],
}))
const testCue = () => void speak(cueText(1000, 332_000, 332))

const COACHING_OPTIONS: { value: StepCoaching; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'steps', label: 'Steps' },
  { value: 'pace', label: 'Steps + pace' },
]
const COACHING_HINTS: Record<StepCoaching, string> = {
  off: 'No spoken steps in a training session.',
  steps: 'Speaks each step and vibrates when it changes.',
  pace: 'Speaks each step, and says "Faster" or "Slower" when you are off its pace.',
}

// "Slowest walk" (#153): a typed pace, else the one suggested from recent walks
const runStore = useRunStore()
const walkSuggestion = ref<WalkSuggestion | null>(null)
onMounted(async () => {
  try {
    walkSuggestion.value = await runStore.loadWalkSuggestion()
  } catch (err) {
    console.warn('[db] could not load recent walks', err)
  }
})
const suggestedWalk = computed(() =>
  walkSuggestion.value && 'pace' in walkSuggestion.value ? walkSuggestion.value : null,
)
const noWalkSuggestion = computed(() => {
  const s = walkSuggestion.value
  if (!s || !('reason' in s)) return ''
  const start = slowestWalk.value.typed === null ? ' Type a pace to start.' : ''
  return `No suggestion yet: ${s.reason}.${start}`
})
const newerWalkSuggestion = computed(
  () => effectiveWalkFloor(slowestWalk.value, walkSuggestion.value).newerSuggestion,
)
const walkText = ref('')
const walkError = ref<string | null>(null)
watch(
  () => slowestWalk.value.typed,
  (typed) => {
    walkText.value = typed === null ? '' : formatMinSec(typed)
    walkError.value = null
  },
  { immediate: true },
)
const updateWalk = (change: Partial<SlowestWalk>) =>
  setSlowestWalk({ ...slowestWalk.value, ...change })

/** Save the typed pace when it is valid; an empty field follows the suggestion */
function saveWalkText() {
  if (walkText.value.trim() === '') {
    walkError.value = null
    if (slowestWalk.value.typed !== null) updateWalk({ typed: null })
    return
  }
  const pace = parseMinSec(walkText.value)
  if (!isWalkPace(pace)) {
    walkError.value = 'Enter a pace from 6:00 to 20:00 per km, for example 10:30.'
    return
  }
  walkError.value = null
  if (pace === slowestWalk.value.typed) walkText.value = formatMinSec(pace)
  else updateWalk({ typed: pace })
}

const summary = computed(() => {
  if (status.value === undefined) return ''
  if (status.value === null) return 'The tracking checks show on the phone.'
  const warn = rows.value.filter((r) => r.tone === 'warn').length
  if (warn > 0) return warn === 1 ? '1 thing needs attention' : `${warn} things need attention`
  if (rows.value.some((r) => r.tone === 'unknown')) return 'Some settings could not be checked'
  return 'Ready to track'
})
</script>

<template>
  <main class="settings">
    <h1>Settings</h1>
    <p class="summary" :data-ready="summary === 'Ready to track'">{{ summary }}</p>

    <section v-for="row in rows" :key="row.key" class="row" :data-tone="row.tone">
      <div class="row__head">
        <div>
          <h2>{{ row.title }}</h2>
          <p v-if="row.tone !== 'warn'" class="row__status">{{ row.text }}</p>
        </div>
        <span v-if="row.tone === 'warn'" class="badge badge--warn">Action needed</span>
        <button
          v-if="row.secondary"
          class="btn btn--quiet btn--small"
          :disabled="busy !== null"
          @click="act(row, row.secondary)"
        >
          {{ row.secondary.label }}
        </button>
      </div>
      <p v-if="row.tone === 'warn'">{{ row.text }}</p>
      <button v-if="row.action" class="btn" :disabled="busy !== null" @click="act(row, row.action)">
        {{ row.action.label }}
      </button>
      <p v-if="row.hint" class="hint">{{ row.hint }}</p>
    </section>

    <section class="row cues" aria-labelledby="cues-title">
      <div class="row__head">
        <div>
          <h2 id="cues-title">Audio cues</h2>
          <p class="row__status">Distance, time and pace</p>
        </div>
        <button class="btn btn--quiet btn--small" aria-label="Test cue" @click="testCue">
          Test
        </button>
      </div>
      <div class="field">
        <span class="field__label">By distance, every</span>
        <OptionBar
          label="Cue by distance"
          :options="DISTANCE_OPTIONS"
          :model-value="cueConfig.distanceKm"
          @update:model-value="setCueConfig({ ...cueConfig, distanceKm: $event })"
        />
      </div>
      <div class="field">
        <span class="field__label">By time, every</span>
        <OptionBar
          label="Cue by time"
          :options="TIME_OPTIONS"
          :model-value="cueConfig.timeMin"
          @update:model-value="setCueConfig({ ...cueConfig, timeMin: $event })"
        />
      </div>
    </section>

    <section class="row coaching" aria-labelledby="coaching-title">
      <h2 id="coaching-title">Training coaching</h2>
      <OptionBar
        label="Training coaching"
        :options="COACHING_OPTIONS"
        :model-value="stepCoaching"
        @update:model-value="setStepCoaching"
      />
      <p class="hint">{{ COACHING_HINTS[stepCoaching] }}</p>
      <div v-if="stepCoaching === 'pace'" class="slowest">
        <div>
          <h3>Slowest pace</h3>
          <p class="hint">For steps without a target pace, in min/km</p>
        </div>
        <div class="slowest__row">
          <span class="slowest__label">Run</span>
          <OptionBar
            class="slowest__control"
            label="Slowest run pace"
            :options="RUN_PACE_OPTIONS"
            :model-value="slowestRunPace"
            @update:model-value="setSlowestRunPace"
          />
        </div>
        <div class="slowest__row">
          <span class="slowest__label">Walk</span>
          <div class="slowest__control">
            <input
              v-if="slowestWalk.on"
              v-model="walkText"
              class="input"
              type="text"
              aria-label="Slowest walk pace"
              :placeholder="suggestedWalk ? formatPace(suggestedWalk.pace) : 'min:s'"
              @change="saveWalkText"
            />
            <span v-else class="hint">Off</span>
          </div>
          <ToggleSwitch
            label="Slowest walk"
            :model-value="slowestWalk.on"
            @update:model-value="updateWalk({ on: $event })"
          />
        </div>
        <template v-if="slowestWalk.on">
          <p v-if="walkError" class="field-error" role="alert">{{ walkError }}</p>
          <div v-if="suggestedWalk" class="row__head">
            <p class="hint">
              Suggested {{ formatPace(suggestedWalk.pace) }}, from {{ suggestedWalk.runs }}
              {{ suggestedWalk.runs === 1 ? 'walk' : 'walks' }} since
              {{ formatDayMonth(suggestedWalk.since) }}
            </p>
            <button
              v-if="newerWalkSuggestion !== null"
              class="btn btn--quiet btn--small"
              @click="updateWalk({ typed: newerWalkSuggestion })"
            >
              Use
            </button>
          </div>
          <p v-else-if="noWalkSuggestion" class="hint">{{ noWalkSuggestion }}</p>
        </template>
      </div>
    </section>

    <section class="row auto-pause" aria-labelledby="auto-pause-title">
      <div class="row__head">
        <div>
          <h2 id="auto-pause-title">Auto-pause</h2>
          <p class="row__status">Pauses when you stop, carries on when you move</p>
        </div>
        <ToggleSwitch
          label="Auto-pause"
          :model-value="autoPause"
          @update:model-value="setAutoPause"
        />
      </div>
    </section>

    <section class="row run-period" aria-labelledby="run-period-title">
      <h2 id="run-period-title">History and map show the last</h2>
      <OptionBar
        label="History and map show the last"
        :options="PERIOD_OPTIONS"
        :model-value="runPeriodDefault"
        @update:model-value="setRunPeriodDefault"
      />
      <p class="hint">Drag the period slider there to see older runs.</p>
    </section>

    <section
      v-if="!demo"
      class="row map-key"
      :data-tone="keySource ? 'ok' : undefined"
      aria-labelledby="map-key-title"
    >
      <div class="row__head">
        <div>
          <h2 id="map-key-title">Map key</h2>
          <p class="row__status" data-testid="map-key-status">{{ keyStatus }}</p>
        </div>
        <button
          class="btn btn--quiet btn--small"
          :aria-expanded="keyOpen"
          :aria-label="keyOpen ? 'Close map key' : 'Change map key'"
          @click="toggleKey"
        >
          {{ keyOpen ? 'Close' : 'Change' }}
        </button>
      </div>
      <template v-if="keyOpen">
        <input
          v-model="keyDraft"
          class="input"
          :class="{ 'input--masked': !keyEditing }"
          type="text"
          aria-label="Map key"
          autocomplete="off"
          autocapitalize="off"
          spellcheck="false"
          @focus="keyEditing = true"
          @blur="keyEditing = false"
          @keydown.enter="saveAndLeave"
        />
        <div class="pair">
          <button class="btn btn--small" :disabled="!keyChanged" @click="saveMapKey">Save</button>
          <button
            class="btn btn--quiet btn--small"
            :disabled="mapKeySetting === null"
            @click="clearMapKey"
          >
            Clear
          </button>
        </div>
        <p class="hint">
          <a :href="MAP_KEY_SIGNUP_URL" target="_blank" rel="noopener"
            >Get a free {{ MAP_KEY_PROVIDER }} key</a
          >. It stays on this phone and is not in backups. Maps you open after this use the new key.
        </p>
      </template>
    </section>

    <section class="row backup" aria-labelledby="backup-title">
      <div>
        <h2 id="backup-title">Backup</h2>
        <p class="row__status">Your runs and programs live only on this phone.</p>
      </div>
      <div class="backup-actions">
        <button
          v-if="backup.downloadsAvailable"
          class="btn"
          :disabled="backup.blocked || backup.nothingToBackUp"
          @click="backup.backUp('downloads')"
        >
          Save to Downloads
        </button>
        <button
          :class="backup.downloadsAvailable ? 'btn btn--quiet' : 'btn'"
          :disabled="backup.blocked || backup.nothingToBackUp"
          @click="backup.backUp('share')"
        >
          Share…
        </button>
      </div>
      <div class="pair">
        <label class="btn btn--quiet btn--small btn--label" :aria-disabled="backup.blocked">
          Restore
          <input
            class="file"
            type="file"
            accept=".json,application/json"
            :disabled="backup.blocked"
            @change="restore"
          />
        </label>
        <label class="btn btn--quiet btn--small btn--label" :aria-disabled="backup.blocked">
          Import GPX
          <!-- No accept filter (#228): Android knows .gpx files only as octet-stream, so a .gpx
               filter would hide them; the app picks out the .gpx files and zips itself -->
          <input class="file" type="file" multiple :disabled="backup.blocked" @change="importGpx" />
        </label>
      </div>
      <p v-if="backup.runActive" class="hint">Finish or stop your run first.</p>
      <p v-else-if="backup.nothingToBackUp" class="hint">Nothing to back up yet.</p>
      <p v-if="backup.message" class="status" role="status">{{ backup.message }}</p>
      <BackupResult v-if="backup.result" :result="backup.result" @close="backup.clearResult()" />
      <p class="hint">The backup holds your full location history and is not encrypted.</p>
    </section>

    <p class="hint build" data-testid="build-info">Version {{ buildLine }}</p>
  </main>
</template>

<style scoped>
.settings {
  box-sizing: border-box;
  flex: 1;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 1rem;
  padding: max(1.5rem, env(safe-area-inset-top)) 1.5rem 1.5rem;
  background: #101418;
  color: #f4f6f8;
  font-family: system-ui, sans-serif;
}

h1 {
  margin: 0;
}

.summary {
  margin: 0;
  font-size: 1.1rem;
  font-weight: 700;
  color: #f5c451;
}

.summary[data-ready='true'] {
  color: #4cc38a;
}

.row {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
  padding: 1rem;
  border-radius: 1rem;
  background: #1a2027;
}

.row[data-tone='warn'] {
  background: #3a2a14;
}

.row__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}

.row__status {
  font-size: 0.9rem;
  color: #9aa5b1;
}

.row[data-tone='ok'] .row__status {
  color: #4cc38a;
}

h2 {
  margin: 0;
  font-size: 1.15rem;
}

p {
  margin: 0;
  line-height: 1.4;
}

.badge {
  padding: 0.2rem 0.6rem;
  border-radius: 999px;
  font-size: 0.8rem;
  font-weight: 700;
}

.badge--warn {
  background: #f5c451;
  color: #101418;
}

.hint {
  font-size: 0.9rem;
  color: #9aa5b1;
}

.btn {
  min-height: 3.5rem;
  border: 0;
  border-radius: 1rem;
  background: #3b4652;
  color: #fff;
  font-size: 1.1rem;
  font-weight: 700;
}

.btn--quiet {
  min-height: 3rem;
  background: transparent;
  border: 2px solid #3b4652;
  color: #c5ced8;
  font-size: 1rem;
}

/* Sits beside a card's title; 2.75rem (44px) is still easy to tap */
.btn--small {
  flex: none;
  min-height: 2.75rem;
  padding: 0 0.7rem;
  border-radius: 0.75rem;
  font-size: 0.85rem;
}

/* Save takes the room, Share sits beside it */
.backup-actions {
  display: flex;
  gap: 0.5rem;
}

.backup-actions .btn {
  flex: 1 1 auto;
  min-height: 3rem;
  padding: 0 0.75rem;
  border-radius: 0.75rem;
  font-size: 1rem;
}

.backup-actions .btn--quiet {
  flex: 0 0 auto;
}

.btn--label {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
}

.btn--label[aria-disabled='true'] {
  opacity: 0.5;
}

/* Visually hidden but still the control behind the label */
.file {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  cursor: pointer;
}

.status {
  font-weight: 700;
  color: #4cc38a;
}

.input {
  box-sizing: border-box;
  width: 100%;
  min-height: 3rem;
  padding: 0 0.9rem;
  border: 2px solid #3b4652;
  border-radius: 0.875rem;
  background: #101418;
  color: #f4f6f8;
  font: inherit;
  font-size: 1rem;
  color-scheme: dark;
}

.input--masked {
  -webkit-text-security: disc;
}

.map-key a {
  color: #8cc4ff;
  overflow-wrap: anywhere;
}

.btn:disabled {
  opacity: 0.6;
}

/* A label above its option bar */
.field {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}

.field__label {
  font-size: 0.9rem;
  color: #c5ced8;
}

.slowest {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  padding-top: 0.9rem;
  border-top: 1px solid #3b4652;
}

h3 {
  margin: 0;
  font-size: 1rem;
}

.slowest__row {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

.slowest__label {
  flex: none;
  width: 2.5rem;
}

.slowest__control {
  flex: 1;
  min-width: 0;
}

/* Two equal buttons side by side */
.pair {
  display: flex;
  gap: 0.5rem;
}

.pair .btn {
  flex: 1;
}

.build {
  text-align: center;
  overflow-wrap: anywhere;
}

.field-error {
  color: #ff9b9b;
}
</style>

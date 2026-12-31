<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useAppResume } from '@/composables/useAppResume'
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

const distanceLabel = (km: number) => (km === 0 ? 'Off' : `${km} km`)
const timeLabel = (min: number) => (min === 0 ? 'Off' : `${min} min`)
const testCue = () => void speak(cueText(1000, 332_000, 332))

const COACHING_OPTIONS: { value: StepCoaching; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'steps', label: 'Steps' },
  { value: 'pace', label: 'Steps + pace' },
]
const coachingHint = computed(() =>
  stepCoaching.value === 'pace'
    ? 'Spoken steps and a vibration, plus "Faster" or "Slower" when you stay off a step\'s target pace ("Walk faster" or "Walk slower" on a walk step). A step without a pace only hears it when slower than its slowest pace.'
    : 'Spoken steps, warnings and a vibration in a training session.',
)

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
      <h2 id="cues-title">Audio cues</h2>
      <p>Spoken distance, time and pace during a run.</p>
      <div class="choice" role="group" aria-label="Cue every distance">
        <span class="choice__label">Every</span>
        <button
          v-for="km in CUE_DISTANCE_OPTIONS"
          :key="km"
          class="btn btn--choice"
          :aria-pressed="cueConfig.distanceKm === km"
          @click="setCueConfig({ ...cueConfig, distanceKm: km })"
        >
          {{ distanceLabel(km) }}
        </button>
      </div>
      <div class="choice" role="group" aria-label="Cue every time">
        <span class="choice__label">Every</span>
        <button
          v-for="min in CUE_TIME_OPTIONS"
          :key="min"
          class="btn btn--choice"
          :aria-pressed="cueConfig.timeMin === min"
          @click="setCueConfig({ ...cueConfig, timeMin: min })"
        >
          {{ timeLabel(min) }}
        </button>
      </div>
      <div class="choice" role="group" aria-label="Training step coaching">
        <span class="choice__label">Training steps</span>
        <button
          v-for="option in COACHING_OPTIONS"
          :key="option.value"
          class="btn btn--choice"
          :aria-pressed="stepCoaching === option.value"
          @click="setStepCoaching(option.value)"
        >
          {{ option.label }}
        </button>
      </div>
      <div v-if="stepCoaching === 'pace'" class="choice" role="group" aria-label="Slowest run pace">
        <span class="choice__label">Slowest run</span>
        <button
          v-for="pace in SLOWEST_RUN_PACE_OPTIONS"
          :key="pace"
          class="btn btn--choice"
          :aria-pressed="slowestRunPace === pace"
          @click="setSlowestRunPace(pace)"
        >
          {{ formatPace(pace) }}
        </button>
      </div>
      <div v-if="stepCoaching === 'pace'" class="walk">
        <div class="choice" role="group" aria-label="Slowest walk">
          <span class="choice__label">Slowest walk</span>
          <button
            v-for="on in [false, true]"
            :key="String(on)"
            class="btn btn--choice"
            :aria-pressed="slowestWalk.on === on"
            @click="updateWalk({ on })"
          >
            {{ on ? 'On' : 'Off' }}
          </button>
        </div>
        <template v-if="slowestWalk.on">
          <div class="walk__field">
            <input
              v-model="walkText"
              class="input"
              type="text"
              aria-label="Slowest walk pace"
              :placeholder="suggestedWalk ? formatPace(suggestedWalk.pace) : 'min:s'"
              @change="saveWalkText"
            />
            <span class="walk__unit">min/km</span>
            <button
              v-if="slowestWalk.typed !== null"
              class="btn btn--quiet walk__clear"
              @click="updateWalk({ typed: null })"
            >
              Clear
            </button>
          </div>
          <p v-if="walkError" class="field-error" role="alert">{{ walkError }}</p>
          <div v-if="suggestedWalk" class="walk__suggestion">
            <p class="hint">
              Suggested {{ formatPace(suggestedWalk.pace) }}, from {{ suggestedWalk.runs }}
              {{ suggestedWalk.runs === 1 ? 'walk' : 'walks' }} since
              {{ formatDayMonth(suggestedWalk.since) }}
            </p>
            <button
              v-if="newerWalkSuggestion !== null"
              class="btn btn--quiet walk__use"
              @click="updateWalk({ typed: newerWalkSuggestion })"
            >
              Use
            </button>
          </div>
          <p v-else-if="noWalkSuggestion" class="hint">{{ noWalkSuggestion }}</p>
        </template>
      </div>
      <p class="hint">{{ coachingHint }}</p>
      <button class="btn btn--quiet" @click="testCue">Test cue</button>
    </section>

    <section class="row auto-pause" aria-labelledby="auto-pause-title">
      <h2 id="auto-pause-title">Auto-pause</h2>
      <p>
        Pauses the run when you stop, at a crossing or a light, and carries on when you move again.
        Says "Stop detected" and "Resumed".
      </p>
      <div class="choice" role="group" aria-label="Auto-pause">
        <button
          v-for="on in [true, false]"
          :key="String(on)"
          class="btn btn--choice"
          :aria-pressed="autoPause === on"
          @click="setAutoPause(on)"
        >
          {{ on ? 'On' : 'Off' }}
        </button>
      </div>
    </section>

    <section class="row run-period" aria-labelledby="run-period-title">
      <h2 id="run-period-title">History and map show the last</h2>
      <p>
        Older runs stay hidden until you drag the period slider; it is back to this when the app
        starts.
      </p>
      <div class="choice" role="group" aria-label="History and map show the last">
        <button
          v-for="option in PERIOD_DEFAULTS"
          :key="option"
          class="btn btn--choice"
          :aria-pressed="runPeriodDefault === option"
          @click="setRunPeriodDefault(option)"
        >
          {{ PERIOD_DEFAULT_LABELS[option] }}
        </button>
      </div>
    </section>

    <section v-if="!demo" class="row map-key" aria-labelledby="map-key-title">
      <h2 id="map-key-title">Map key</h2>
      <p>
        Maps need a {{ MAP_KEY_PROVIDER }} key. Get a free one at
        <a :href="MAP_KEY_SIGNUP_URL" target="_blank" rel="noopener">{{ MAP_KEY_SIGNUP_URL }}</a
        >.
      </p>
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
      <div class="choice">
        <button class="btn btn--choice" :disabled="!keyChanged" @click="saveMapKey">Save</button>
        <button
          class="btn btn--quiet btn--choice"
          :disabled="mapKeySetting === null"
          @click="clearMapKey"
        >
          Clear
        </button>
      </div>
      <p class="status" data-testid="map-key-status">{{ keyStatus }}</p>
      <p class="hint">
        Kept on this phone only, not in backups. Maps you open after this use the new key.
      </p>
    </section>

    <section class="row backup" aria-labelledby="backup-title">
      <h2 id="backup-title">Backup</h2>
      <p>
        Your runs and training programs live only on this phone. Save them to a file you can keep
        elsewhere.
      </p>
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
      <label class="btn btn--quiet btn--label" :aria-disabled="backup.blocked">
        Restore from backup
        <input
          class="file"
          type="file"
          accept=".json,application/json"
          :disabled="backup.blocked"
          @change="restore"
        />
      </label>
      <label class="btn btn--quiet btn--label" :aria-disabled="backup.blocked">
        Import runs from GPX
        <!-- No accept filter (#228): Android knows .gpx files only as octet-stream, so a .gpx
             filter would hide them; the app picks out the .gpx files and zips itself -->
        <input class="file" type="file" multiple :disabled="backup.blocked" @change="importGpx" />
      </label>
      <p v-if="backup.runActive" class="hint">Finish or stop your run first.</p>
      <p v-else-if="backup.nothingToBackUp" class="hint">Nothing to back up yet.</p>
      <p v-if="backup.message" class="status" role="status">{{ backup.message }}</p>
      <BackupResult v-if="backup.result" :result="backup.result" @close="backup.clearResult()" />
      <p class="hint">The file holds your full location history and is not encrypted.</p>
      <p class="hint">Import adds runs from GPX files, or a zip of them, exported by other apps.</p>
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
  gap: 0.75rem;
}

.backup-actions .btn {
  flex: 1 1 auto;
}

.backup-actions .btn--quiet {
  flex: 0 0 auto;
  min-height: 3.5rem;
  padding: 0 1.25rem;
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
  min-height: 3.5rem;
  padding: 0 1rem;
  border: 2px solid #3b4652;
  border-radius: 1rem;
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

.choice {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}

.choice__label {
  min-width: 3.5rem;
  color: #9aa5b1;
}

.btn--choice {
  flex: 1;
  min-width: 3.5rem;
  padding: 0 0.5rem;
}

.btn--choice[aria-pressed='true'] {
  background: #1f9d55;
}

.btn:disabled {
  opacity: 0.6;
}

.walk {
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
}

.walk__field,
.walk__suggestion {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

.walk__field .input {
  box-sizing: border-box;
  width: 7rem;
  min-height: 3.5rem;
  padding: 0 1rem;
  border: 2px solid #3b4652;
  border-radius: 1rem;
  background: #101418;
  color: #f4f6f8;
  font: inherit;
  font-size: 1.1rem;
  color-scheme: dark;
}

.walk__unit {
  color: #9aa5b1;
}

.walk__clear,
.walk__use {
  margin-left: auto;
  padding: 0 1rem;
}

.walk__suggestion .hint {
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

import { ref } from 'vue'
import { isPeriodDefault, type PeriodDefault } from '@/lib/runPeriod'
import {
  CUE_DISTANCE_OPTIONS,
  CUE_TIME_OPTIONS,
  DEFAULT_CUE_CONFIG,
  type CueConfig,
  type CueDistanceKm,
  type CueTimeMin,
} from '@/lib/cues'
import {
  DEFAULT_SLOWEST_RUN_PACE,
  SLOWEST_RUN_PACE_OPTIONS,
  type SlowestRunPace,
} from '@/lib/paceCoach'
import { TREND_CARDS, type TrendCard } from '@/lib/trends'
import { toPreset, withDefaultPreset, type TimerPreset } from '@/lib/timer'
import {
  DEFAULT_SLOWEST_WALK,
  WALK_PACE_MAX,
  WALK_PACE_MIN,
  type SlowestWalk,
} from '@/lib/walkPace'

const CUES_KEY = 'run-tracker.cues'

/** Saved cue choice; anything missing, unreadable or out of range falls back to the default. */
export function loadCueConfig(): CueConfig {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(CUES_KEY) ?? 'null')
    if (typeof raw !== 'object' || raw === null) return { ...DEFAULT_CUE_CONFIG }
    const { distanceKm, timeMin } = raw as Record<string, unknown>
    return {
      distanceKm: CUE_DISTANCE_OPTIONS.includes(distanceKm as CueDistanceKm)
        ? (distanceKm as CueDistanceKm)
        : DEFAULT_CUE_CONFIG.distanceKm,
      timeMin: CUE_TIME_OPTIONS.includes(timeMin as CueTimeMin)
        ? (timeMin as CueTimeMin)
        : DEFAULT_CUE_CONFIG.timeMin,
    }
  } catch {
    return { ...DEFAULT_CUE_CONFIG }
  }
}

/** Shared by Settings and the run screen, so a change applies to a run in progress. */
export const cueConfig = ref<CueConfig>(loadCueConfig())

export function setCueConfig(next: CueConfig) {
  cueConfig.value = next
  try {
    localStorage.setItem(CUES_KEY, JSON.stringify(next))
  } catch (err) {
    console.warn('Could not save settings', err)
  }
}

const FOLLOWED_KEY = 'run-tracker.followed-program'

/** The program whose next session the Run screen offers (#40); null when none is followed. */
export function loadFollowedProgram(): string | null {
  try {
    const id = localStorage.getItem(FOLLOWED_KEY)
    return id === null || id === '' ? null : id
  } catch {
    return null
  }
}

/** Kept on this phone only; it can name a program that was deleted since, which reads as none. */
export const followedProgramId = ref<string | null>(loadFollowedProgram())

export function setFollowedProgram(id: string | null) {
  followedProgramId.value = id
  try {
    if (id === null) localStorage.removeItem(FOLLOWED_KEY)
    else localStorage.setItem(FOLLOWED_KEY, id)
  } catch (err) {
    console.warn('Could not save settings', err)
  }
}

const STEP_COACHING_KEY = 'run-tracker.step-announcements'

/**
 * Coaching in a training session: spoken steps and vibration (#66), plus pace corrections
 * (#103) when asked for. The key and its 'on'/'off' values predate #103: 'on' still means steps.
 */
export type StepCoaching = 'off' | 'steps' | 'pace'
const STORED: Record<StepCoaching, string> = { off: 'off', steps: 'on', pace: 'pace' }

/** Steps unless switched off or up; corrections are opt-in. */
export function loadStepCoaching(): StepCoaching {
  try {
    const raw = localStorage.getItem(STEP_COACHING_KEY)
    if (raw === STORED.off) return 'off'
    if (raw === STORED.pace) return 'pace'
    return 'steps'
  } catch {
    return 'steps'
  }
}

export const stepCoaching = ref<StepCoaching>(loadStepCoaching())

export function setStepCoaching(next: StepCoaching) {
  stepCoaching.value = next
  try {
    localStorage.setItem(STEP_COACHING_KEY, STORED[next])
  } catch (err) {
    console.warn('Could not save settings', err)
  }
}

const SLOWEST_RUN_PACE_KEY = 'run-tracker.slowest-run-pace'

/** Slower than this on a run step without a pace gets "Faster" (#103); s/km */
export function loadSlowestRunPace(): SlowestRunPace {
  try {
    const raw = Number(localStorage.getItem(SLOWEST_RUN_PACE_KEY))
    return SLOWEST_RUN_PACE_OPTIONS.includes(raw as SlowestRunPace)
      ? (raw as SlowestRunPace)
      : DEFAULT_SLOWEST_RUN_PACE
  } catch {
    return DEFAULT_SLOWEST_RUN_PACE
  }
}

export const slowestRunPace = ref<SlowestRunPace>(loadSlowestRunPace())

export function setSlowestRunPace(next: SlowestRunPace) {
  slowestRunPace.value = next
  try {
    localStorage.setItem(SLOWEST_RUN_PACE_KEY, String(next))
  } catch (err) {
    console.warn('Could not save settings', err)
  }
}

const SLOWEST_WALK_KEY = 'run-tracker.slowest-walk'

/** A typed walk pace in range, whole seconds; anything else is no typed pace */
export function isWalkPace(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= WALK_PACE_MIN &&
    value <= WALK_PACE_MAX
  )
}

/** "Slowest walk" for walk steps (#153); off unless switched on, a bad field falls back alone */
export function loadSlowestWalk(): SlowestWalk {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(SLOWEST_WALK_KEY) ?? 'null')
    if (typeof raw !== 'object' || raw === null) return { ...DEFAULT_SLOWEST_WALK }
    const { on, typed } = raw as Record<string, unknown>
    return {
      on: typeof on === 'boolean' ? on : DEFAULT_SLOWEST_WALK.on,
      typed: isWalkPace(typed) ? typed : null,
    }
  } catch {
    return { ...DEFAULT_SLOWEST_WALK }
  }
}

export const slowestWalk = ref<SlowestWalk>(loadSlowestWalk())

export function setSlowestWalk(next: SlowestWalk) {
  slowestWalk.value = next
  try {
    localStorage.setItem(SLOWEST_WALK_KEY, JSON.stringify(next))
  } catch (err) {
    console.warn('Could not save settings', err)
  }
}

const AUTO_PAUSE_KEY = 'run-tracker.auto-pause'

/** Auto-pause when standing still (#154), on every run, free or session; on unless switched off */
export function loadAutoPause(): boolean {
  try {
    return localStorage.getItem(AUTO_PAUSE_KEY) !== 'off'
  } catch {
    return true
  }
}

export const autoPause = ref(loadAutoPause())

export function setAutoPause(on: boolean) {
  autoPause.value = on
  try {
    localStorage.setItem(AUTO_PAUSE_KEY, on ? 'on' : 'off')
  } catch (err) {
    console.warn('Could not save settings', err)
  }
}

const TIMER_PRESETS_KEY = 'run-tracker.timer-presets'

/**
 * Exercise timer presets (#124), kept on this phone only (not in the backup). The 2-minute
 * default is always first; malformed entries are left out.
 */
export function loadTimerPresets(): TimerPreset[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(TIMER_PRESETS_KEY) ?? 'null')
    if (!Array.isArray(raw)) return withDefaultPreset([])
    return withDefaultPreset(raw.map(toPreset).filter((p): p is TimerPreset => p !== null))
  } catch {
    return withDefaultPreset([])
  }
}

export const timerPresets = ref<TimerPreset[]>(loadTimerPresets())

/** Save the whole list; false when the phone would not store it (the list is left unchanged) */
export function setTimerPresets(next: TimerPreset[]): boolean {
  const list = withDefaultPreset(next)
  try {
    localStorage.setItem(TIMER_PRESETS_KEY, JSON.stringify(list))
  } catch (err) {
    console.warn('Could not save timer presets', err)
    return false
  }
  timerPresets.value = list
  return true
}

const MAP_KEY_KEY = 'run-tracker.map-key'

/** A blank key is no key; a pasted key loses the spaces around it */
function cleanMapKey(key: string | null): string | null {
  const trimmed = key?.trim() ?? ''
  return trimmed === '' ? null : trimmed
}

/**
 * Map key typed into Settings (#197), for builds that ship without one. Kept on this phone only:
 * settings live outside the database, so a backup never holds it.
 */
export function loadMapKey(): string | null {
  try {
    return cleanMapKey(localStorage.getItem(MAP_KEY_KEY))
  } catch {
    return null
  }
}

export const mapKeySetting = ref<string | null>(loadMapKey())

/** Save a key, or clear it with null or a blank one */
export function setMapKey(key: string | null) {
  const next = cleanMapKey(key)
  mapKeySetting.value = next
  try {
    if (next === null) localStorage.removeItem(MAP_KEY_KEY)
    else localStorage.setItem(MAP_KEY_KEY, next)
  } catch (err) {
    console.warn('Could not save settings', err)
  }
}

const HEATMAP_MODE_KEY = 'run-tracker.heatmap-mode'
export type HeatmapMode = 'heat' | 'training'

/** How the heatmap colours routes (#209): all one heat colour, or by training; heat at first */
export function loadHeatmapMode(): HeatmapMode {
  try {
    return localStorage.getItem(HEATMAP_MODE_KEY) === 'training' ? 'training' : 'heat'
  } catch {
    return 'heat'
  }
}

export const heatmapMode = ref<HeatmapMode>(loadHeatmapMode())

export function setHeatmapMode(mode: HeatmapMode) {
  heatmapMode.value = mode
  try {
    localStorage.setItem(HEATMAP_MODE_KEY, mode)
  } catch (err) {
    console.warn('Could not save settings', err)
  }
}

const PACE_UNIT_KEY = 'run-tracker.pace-unit'
export type PaceUnit = 'pace' | 'speed'

/** Run details show pace (min/km) or speed (km/h) (#218); pace at first */
export function loadPaceUnit(): PaceUnit {
  try {
    return localStorage.getItem(PACE_UNIT_KEY) === 'speed' ? 'speed' : 'pace'
  } catch {
    return 'pace'
  }
}

export const paceUnit = ref<PaceUnit>(loadPaceUnit())

export function setPaceUnit(unit: PaceUnit) {
  paceUnit.value = unit
  try {
    localStorage.setItem(PACE_UNIT_KEY, unit)
  } catch (err) {
    console.warn('Could not save settings', err)
  }
}

const RUN_PERIOD_KEY = 'run-tracker.run-period'

/** The period the heatmap and History open on (#229): the last year unless changed */
export function loadRunPeriodDefault(): PeriodDefault {
  try {
    const stored = localStorage.getItem(RUN_PERIOD_KEY)
    return isPeriodDefault(stored) ? stored : '1y'
  } catch {
    return '1y'
  }
}

export const runPeriodDefault = ref<PeriodDefault>(loadRunPeriodDefault())

export function setRunPeriodDefault(next: PeriodDefault) {
  runPeriodDefault.value = next
  try {
    localStorage.setItem(RUN_PERIOD_KEY, next)
  } catch (err) {
    console.warn('Could not save settings', err)
  }
}

const TREND_CARDS_KEY = 'run-tracker.trend-cards'

/** The Trends cards switched away from their default (#239), so a card added later keeps its own */
export type TrendCardChoices = Partial<Record<TrendCard, boolean>>

export function loadTrendCards(): TrendCardChoices {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(TREND_CARDS_KEY) ?? 'null')
    if (typeof raw !== 'object' || raw === null) return {}
    const stored = raw as Record<string, unknown>
    const choices: TrendCardChoices = {}
    for (const { id, on } of TREND_CARDS) if (stored[id] === !on) choices[id] = !on
    return choices
  } catch {
    return {}
  }
}

export const trendCards = ref<TrendCardChoices>(loadTrendCards())

export const isTrendCardOn = (id: TrendCard): boolean =>
  trendCards.value[id] ?? TREND_CARDS.find((c) => c.id === id)!.on

export function setTrendCard(id: TrendCard, on: boolean) {
  const next = { ...trendCards.value, [id]: on }
  if (on === TREND_CARDS.find((c) => c.id === id)!.on) delete next[id]
  trendCards.value = next
  try {
    localStorage.setItem(TREND_CARDS_KEY, JSON.stringify(next))
  } catch (err) {
    console.warn('Could not save settings', err)
  }
}

const pad = (n: number) => String(n).padStart(2, '0')

/** 3725000 -> "1:02:05", 65000 -> "01:05" */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
}

/** Whether a pace can be shown; slower than 60 min/km is walking-pace noise, not a run */
export const isKnownPace = (secPerKm: number | null): secPerKm is number =>
  secPerKm !== null && Number.isFinite(secPerKm) && secPerKm > 0 && secPerKm < 3600

/** Seconds per km -> "5:30", or "--:--" when unknown. */
export function formatPace(secPerKm: number | null): string {
  if (!isKnownPace(secPerKm)) return '--:--'
  const total = Math.round(secPerKm)
  return `${Math.floor(total / 60)}:${pad(total % 60)}`
}

/** Seconds per km -> "10.9" (km/h), or "--.-" whenever formatPace has no pace to show (#218). */
export function formatSpeed(secPerKm: number | null): string {
  return isKnownPace(secPerKm) ? (3600 / secPerKm).toFixed(1) : '--.-'
}

/** Metres -> "2.35" (km, two decimals). */
export function formatDistanceKm(meters: number): string {
  return (meters / 1000).toFixed(2)
}

/** "12 runs", or "3 of 12 runs" when only some of them are shown */
export function formatRunCount(shown: number, total: number): string {
  const unit = total === 1 ? 'run' : 'runs'
  return shown === total ? `${total} ${unit}` : `${shown} of ${total} ${unit}`
}

/** Metres -> "350 m" below a km, else "1.5 km" (up to two decimals) */
export function formatMetres(m: number): string {
  return m < 1000 ? `${Math.round(m)} m` : `${Number((m / 1000).toFixed(2))} km`
}

/**
 * Epoch ms -> "Mon 26 Oct" in the phone's time zone, with the year when it is not this year
 * ("Wed 15 Apr 2020"): imported runs (#228) can be years old.
 */
export function formatRunDate(ms: number, now = Date.now()): string {
  const date = new Date(ms)
  return date
    .toLocaleDateString('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      ...(date.getFullYear() !== new Date(now).getFullYear() ? { year: 'numeric' } : {}),
    })
    .replace(',', '') // en-GB puts a comma after the weekday once the year is in
}

/** Epoch ms -> "2 Nov" in the phone's time zone. */
export function formatDayMonth(ms: number): string {
  return new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

/** Longest name a run can be given */
export const MAX_RUN_NAME_LENGTH = 60

/** What a run is called in lists and headers: its name, else the date and time it started. */
export function runTitle(run: { name: string | null; startedAt: number }): string {
  return run.name ?? `${formatRunDate(run.startedAt)} · ${formatClock(run.startedAt)}`
}

/** Epoch ms -> "07:12" (24 h) in the phone's time zone. */
export function formatClock(ms: number): string {
  return new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
}

/**
 * Both ends of a time span as "07:12", or as "07:12:05" when they fall in the same minute, so a
 * short span doesn't read "from 07:12 to 07:12".
 */
export function formatClockSpan(fromMs: number, toMs: number): [string, string] {
  const from = formatClock(fromMs)
  const to = formatClock(toMs)
  if (from !== to) return [from, to]
  const withSeconds = (ms: number) =>
    new Date(ms).toLocaleTimeString('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
  return [withSeconds(fromMs), withSeconds(toMs)]
}

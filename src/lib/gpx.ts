import type { TrackPoint } from '@/lib/geo'
import { acceptedPoints } from '@/lib/runStats'
import { RUN_PART_LABELS, type RunPartKind } from '@/lib/runParts'

const pad = (n: number) => String(n).padStart(2, '0')

const escapeXml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Local date and time parts: ["2026-10-26", "07", "05"] */
function localParts(ms: number): [string, string, string] {
  const d = new Date(ms)
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  return [date, pad(d.getHours()), pad(d.getMinutes())]
}

/** What a part adds to the file name (#152); the full record adds nothing */
const PART_SUFFIX: Record<RunPartKind, string> = { full: '', session: '-session', main: '-main' }

/** "run-2026-10-26-0705.gpx", local time; a part adds "-session" or "-main" */
export function gpxFileName(startedAt: number, part: RunPartKind = 'full'): string {
  const [date, h, m] = localParts(startedAt)
  return `run-${date}-${h}${m}${PART_SUFFIX[part]}.gpx`
}

/** "Run 2026-10-26 07:05", local time; a part adds " (Main work)" and the like */
function trackName(startedAt: number, part: RunPartKind): string {
  const [date, h, m] = localParts(startedAt)
  return `Run ${date} ${h}:${m}` + (part === 'full' ? '' : ` (${RUN_PART_LABELS[part]})`)
}

/**
 * GPX 1.1 for a run: one track with one segment per start/resume, so a pause is a gap and not a
 * straight line. Only the points the run maths counts are written (see `acceptedPoints`), so the
 * file's distance equals the app's; the raw fixes stay in the database. For a part of a session
 * run (#152), `segments` are that part's fixes and the track name says which part it is.
 */
export function buildGpx(
  startedAt: number,
  segments: TrackPoint[][],
  part: RunPartKind = 'full',
): string {
  const trkpt = (p: TrackPoint) =>
    `      <trkpt lat="${p.lat.toFixed(7)}" lon="${p.lon.toFixed(7)}">` +
    (p.altitude !== undefined ? `<ele>${p.altitude.toFixed(1)}</ele>` : '') +
    `<time>${new Date(p.timestamp).toISOString()}</time></trkpt>`

  const trksegs = segments
    .map(acceptedPoints)
    .filter((points) => points.length > 0)
    .map((points) => `    <trkseg>\n${points.map(trkpt).join('\n')}\n    </trkseg>`)

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="Run Tracker" xmlns="http://www.topografix.com/GPX/1/1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd">',
    `  <metadata><time>${new Date(startedAt).toISOString()}</time></metadata>`,
    '  <trk>',
    `    <name>${escapeXml(trackName(startedAt, part))}</name>`,
    ...trksegs,
    '  </trk>',
    '</gpx>',
    '',
  ].join('\n')
}

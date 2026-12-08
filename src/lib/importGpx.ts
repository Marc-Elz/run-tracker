import { unzip, type Unzipped } from 'fflate'
import type { TrackPoint } from '@/lib/geo'
import type { RunRecord, StoredPoint } from '@/lib/db/runRepository'
import { summarizeTrack } from '@/lib/runStats'
import { MAX_RUN_NAME_LENGTH } from '@/lib/format'

/** One GPX file read into tracks: what a run is built from (#228) */
export interface ParsedGpx {
  /** The track's name, trimmed and cut to fit a run name; null when it has none */
  name: string | null
  startedAt: number
  /** One list per `<trkseg>` that has points, each sorted by time */
  segments: TrackPoint[][]
}

/** A file the user picked: a GPX file, a zip of them, or anything else (ignored) */
export interface PickedFile {
  name: string
  arrayBuffer(): Promise<ArrayBuffer>
}

/** A GPX text to import, under its file name (inside a zip: its path there) */
export interface GpxText {
  name: string
  text: string
}

export interface ImportTarget {
  listFinished(): Promise<RunRecord[]>
  importRun(run: RunRecord, points: StoredPoint[]): Promise<boolean>
}

export interface ImportResult {
  added: number
  /** Overlapping a run already on the phone, or another file of the same import */
  duplicates: number
  /** Names of GPX files and zips that could not be read */
  unreadable: string[]
}

export type Progress = (done: number, total: number) => void

const isGpxName = (name: string) => name.toLowerCase().endsWith('.gpx')
const isZipName = (name: string) => name.toLowerCase().endsWith('.zip')

/** A child element by local name, so a GPX with or without its namespace prefix reads the same */
const child = (parent: Element, name: string) =>
  Array.from(parent.children).find((c) => c.localName === name) ?? null
const children = (parent: Element, name: string) =>
  Array.from(parent.children).filter((c) => c.localName === name)

/** An ISO time as epoch ms; null when missing or not a date */
function timeOf(el: Element | null): number | null {
  const text = el?.textContent?.trim()
  if (!text) return null
  const ms = Date.parse(text)
  return Number.isNaN(ms) ? null : ms
}

function toPoint(trkpt: Element): TrackPoint | null {
  const latText = trkpt.getAttribute('lat')
  const lonText = trkpt.getAttribute('lon')
  if (!latText?.trim() || !lonText?.trim()) return null
  const lat = Number(latText)
  const lon = Number(lonText)
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180)
    return null
  const timestamp = timeOf(child(trkpt, 'time'))
  if (timestamp === null) return null
  const point: TrackPoint = { lat, lon, timestamp }
  const ele = child(trkpt, 'ele')?.textContent?.trim()
  if (ele) {
    const altitude = Number(ele)
    if (Number.isFinite(altitude)) point.altitude = altitude
  }
  return point
}

function cleanName(text: string | null | undefined): string | null {
  const name = text?.trim().replace(/\s+/g, ' ')
  return name ? name.slice(0, MAX_RUN_NAME_LENGTH).trim() : null
}

/**
 * Read a GPX file into one run's tracks: every `<trk>` in order, one segment per `<trkseg>` that
 * has points. A point without coordinates or a valid time is left out, and each segment is sorted
 * by time, as the phone's database returns them. The start is the file's own start time
 * (`<metadata><time>`, as this app writes it, else `<trk><time>`, as Runkeeper does), else the
 * first point; never later than the first point. Null when the XML is broken, it is not a GPX
 * file, or fewer than 2 points are left.
 */
export function parseGpx(text: string): ParsedGpx | null {
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  const gpx = doc.documentElement
  // Broken XML does not throw: the parser returns a document holding a <parsererror>
  if (doc.getElementsByTagName('parsererror').length > 0 || gpx.localName !== 'gpx') return null

  const tracks = children(gpx, 'trk')
  const segments: TrackPoint[][] = []
  for (const trk of tracks) {
    for (const trkseg of children(trk, 'trkseg')) {
      const points = children(trkseg, 'trkpt')
        .map(toPoint)
        .filter((p): p is TrackPoint => p !== null)
      // Stable sort: points with the same time keep their file order
      points.sort((a, b) => a.timestamp - b.timestamp)
      if (points.length > 0) segments.push(points)
    }
  }
  const all = segments.flat()
  if (all.length < 2) return null

  const firstPoint = Math.min(...segments.map((s) => s[0]!.timestamp))
  const metadata = child(gpx, 'metadata')
  const declared =
    (metadata && timeOf(child(metadata, 'time'))) ??
    (tracks[0] ? timeOf(child(tracks[0], 'time')) : null)
  const startedAt = declared !== null && declared <= firstPoint ? declared : firstPoint

  const name =
    cleanName(tracks[0] && child(tracks[0], 'name')?.textContent) ??
    cleanName(metadata && child(metadata, 'name')?.textContent)

  return { name, startedAt, segments }
}

/** A finished, imported run from a parsed GPX file, with its points, under a new id */
export function gpxRun(parsed: ParsedGpx, id: string): { run: RunRecord; points: StoredPoint[] } {
  const { distanceM, movingMs } = summarizeTrack(parsed.segments)
  const last = Math.max(...parsed.segments.map((s) => s[s.length - 1]!.timestamp))
  // Pauses are the gaps between segments, so elapsed time is the segments' own spans
  const elapsedMs = parsed.segments.reduce(
    (sum, s) => sum + (s[s.length - 1]!.timestamp - s[0]!.timestamp),
    0,
  )
  return {
    run: {
      id,
      name: parsed.name,
      status: 'finished',
      startedAt: parsed.startedAt,
      finishedAt: last,
      elapsedMs,
      segment: parsed.segments.length - 1,
      segmentStartedAt: null,
      movingMs,
      distanceM,
      sessionId: null,
      recordingLostAt: null,
      source: 'gpx',
    },
    points: parsed.segments.flatMap((s, segment) => s.map((p) => ({ ...p, segment }))),
  }
}

/** The `.gpx` entries of a zip, in any folder; nothing else in it is unpacked */
export function gpxEntriesOfZip(bytes: Uint8Array): Promise<GpxText[]> {
  return new Promise((resolve, reject) => {
    // Async: fflate unpacks in a web worker where it can, so the screen keeps responding (#232)
    unzip(bytes, { filter: (file) => isGpxName(file.name) }, (err, files: Unzipped) => {
      if (err) return reject(err)
      const decoder = new TextDecoder()
      resolve(
        Object.entries(files)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([name, data]) => ({ name, text: decoder.decode(data) })),
      )
    })
  })
}

/**
 * The GPX texts in the picked files: `.gpx` files as they are, and the `.gpx` entries of `.zip`
 * files. Other files are ignored, so picking a whole export folder works. A zip that can't be
 * opened, or that holds no GPX file, is named as unreadable.
 */
export async function collectGpx(
  files: readonly PickedFile[],
): Promise<{ gpx: GpxText[]; unreadable: string[] }> {
  const gpx: GpxText[] = []
  const unreadable: string[] = []
  const decoder = new TextDecoder()
  for (const file of files) {
    if (isGpxName(file.name)) {
      gpx.push({ name: file.name, text: decoder.decode(await file.arrayBuffer()) })
    } else if (isZipName(file.name)) {
      try {
        const entries = await gpxEntriesOfZip(new Uint8Array(await file.arrayBuffer()))
        if (entries.length === 0) unreadable.push(file.name)
        gpx.push(...entries)
      } catch {
        unreadable.push(file.name)
      }
    }
  }
  return { gpx, unreadable }
}

interface Span {
  start: number
  end: number
}

/** Strict: a run that ends exactly when the other starts does not overlap it */
const overlaps = (a: Span, b: Span) => a.start < b.end && b.start < a.end

/**
 * Import GPX texts as finished runs. A file whose time span overlaps a run already on the phone
 * (or one imported before it in the same go) is a duplicate and skipped, so importing again adds
 * nothing, and this app's own GPX exports are recognised. A file that can't be read is named.
 * Each run is stored in one transaction; a storage error stops the import, and the runs stored
 * before it stay.
 */
export async function importGpx(
  target: ImportTarget,
  files: readonly GpxText[],
  onProgress?: Progress,
  newId: () => string = () => crypto.randomUUID(),
): Promise<ImportResult> {
  const spans: Span[] = (await target.listFinished()).map((r) => ({
    start: r.startedAt,
    end: r.finishedAt ?? r.startedAt,
  }))
  const result: ImportResult = { added: 0, duplicates: 0, unreadable: [] }
  for (const [i, file] of files.entries()) {
    const parsed = parseGpx(file.text)
    if (!parsed) {
      result.unreadable.push(file.name)
    } else {
      const { run, points } = gpxRun(parsed, newId())
      const span = { start: run.startedAt, end: run.finishedAt! }
      if (spans.some((s) => overlaps(s, span))) {
        result.duplicates++
      } else if (await target.importRun(run, points)) {
        spans.push(span)
        result.added++
      } else {
        result.duplicates++
      }
    }
    onProgress?.(i + 1, files.length)
  }
  return result
}

const MAX_NAMES = 3

/** The line shown after an import, e.g. "Imported 81 runs, 2 already on this phone" */
export function importResultText({ added, duplicates, unreadable }: ImportResult): string {
  const runs = (n: number) => (n === 1 ? '1 run' : `${n} runs`)
  if (added === 0 && duplicates === 0 && unreadable.length === 0) {
    return 'No GPX files found. Pick .gpx files or a zip that holds them.'
  }
  const parts = [`Imported ${runs(added)}`]
  if (duplicates > 0) parts.push(`${duplicates} already on this phone`)
  if (unreadable.length > 0) {
    const shown = unreadable.slice(0, MAX_NAMES).join(', ')
    const more = unreadable.length > MAX_NAMES ? ` and ${unreadable.length - MAX_NAMES} more` : ''
    const files = unreadable.length === 1 ? '1 file' : `${unreadable.length} files`
    parts.push(`${files} not readable: ${shown}${more}`)
  }
  return parts.join(', ')
}

import { describe, expect, it, vi } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import type { TrackPoint } from '../geo'
import { buildGpx } from '../gpx'
import { summarizeTrack } from '../runStats'
import { MAX_RUN_NAME_LENGTH } from '../format'
import type { RunRecord, StoredPoint } from '../db/runRepository'
import {
  collectGpx,
  gpxRun,
  importGpx,
  importResultText,
  parseGpx,
  type ImportTarget,
  type PickedFile,
} from '../importGpx'

const T0 = Date.UTC(2020, 3, 15, 9, 56, 51)
const iso = (ms: number) => new Date(ms).toISOString().replace('.000', '')

/** A point every 5 s, ~11 m apart (about 8 min/km) */
const trkpt = (i: number, t0 = T0, extra = '') =>
  `<trkpt lat="${(53.15 + i * 0.0001).toFixed(6)}" lon="6.38"><ele>1.8</ele><time>${iso(t0 + i * 5_000)}</time>${extra}</trkpt>`

const seg = (from: number, to: number, t0 = T0) =>
  `<trkseg>${Array.from({ length: to - from }, (_, k) => trkpt(from + k, t0)).join('')}</trkseg>`

/** Shaped like a Runkeeper export: a track name and time, and a segment per pause */
const runkeeper = (body: string, { name = 'Running 4/15/20 11:56 am', time = T0 } = {}) =>
  `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Runkeeper" xmlns="http://www.topografix.com/GPX/1/1">
<trk><name><![CDATA[${name}]]></name><time>${iso(time)}</time>${body}</trk></gpx>`

const file = (name: string, content: string | Uint8Array): PickedFile => ({
  name,
  arrayBuffer: async () => {
    const bytes = typeof content === 'string' ? strToU8(content) : content
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
  },
})

/** An import target holding `existing`, storing what is imported */
function target(existing: RunRecord[] = []) {
  const runs = [...existing]
  const stored: { run: RunRecord; points: StoredPoint[] }[] = []
  const t: ImportTarget = {
    listFinished: vi.fn<ImportTarget['listFinished']>(async () => runs),
    importRun: vi.fn<ImportTarget['importRun']>(async (run, points) => {
      stored.push({ run, points })
      return true
    }),
  }
  return { t, stored }
}

let n = 0
const newId = () => `id-${++n}`

describe('parseGpx', () => {
  it('reads a Runkeeper track: name, start, one segment per trkseg, elevation', () => {
    const parsed = parseGpx(runkeeper(seg(0, 10) + seg(20, 30)))!
    expect(parsed.name).toBe('Running 4/15/20 11:56 am')
    expect(parsed.startedAt).toBe(T0)
    expect(parsed.segments.map((s) => s.length)).toEqual([10, 10])
    expect(parsed.segments[0]![0]).toEqual({ lat: 53.15, lon: 6.38, timestamp: T0, altitude: 1.8 })
  })

  it("takes the start from this app's own export, which can be before the first point", () => {
    const start = T0 - 20_000
    const points: TrackPoint[] = [0, 1, 2].map((i) => ({
      lat: 52 + i * 0.001,
      lon: 4,
      timestamp: T0 + i * 30_000,
    }))
    const parsed = parseGpx(buildGpx(start, [points]))!
    expect(parsed.startedAt).toBe(start)
    expect(parsed.name).toMatch(/^Run /)
    expect(parsed.segments[0]).toHaveLength(3)
  })

  it('uses the first point when the declared start is missing or after it', () => {
    const body = seg(0, 5)
    const none = `<gpx xmlns="http://www.topografix.com/GPX/1/1"><trk>${body}</trk></gpx>`
    expect(parseGpx(none)!.startedAt).toBe(T0)
    expect(parseGpx(none)!.name).toBeNull()
    expect(parseGpx(runkeeper(body, { time: T0 + 60_000 }))!.startedAt).toBe(T0)
  })

  it('leaves out points without a time or coordinates, and empty segments', () => {
    const bad =
      '<trkpt lat="53" lon="6"><time>soon</time></trkpt><trkpt lon="6"><time>2020-04-15T10:00:00Z</time></trkpt><trkpt lat="53" lon="6"></trkpt>'
    const parsed = parseGpx(runkeeper(`<trkseg>${bad}</trkseg>${seg(0, 3)}<trkseg></trkseg>`))!
    expect(parsed.segments.map((s) => s.length)).toEqual([3])
  })

  it('sorts each segment by time', () => {
    const xml = runkeeper(`<trkseg>${trkpt(2)}${trkpt(0)}${trkpt(1)}</trkseg>`)
    const times = parseGpx(xml)!.segments[0]!.map((p) => p.timestamp)
    expect(times).toEqual([T0, T0 + 5_000, T0 + 10_000])
  })

  it('cuts a long name to fit a run name', () => {
    const parsed = parseGpx(runkeeper(seg(0, 3), { name: `  ${'x'.repeat(80)}  ` }))!
    expect(parsed.name).toHaveLength(MAX_RUN_NAME_LENGTH)
  })

  it('reads nothing from broken XML, another XML file or fewer than 2 points', () => {
    expect(parseGpx('<gpx><trk><trkseg>')).toBeNull()
    expect(parseGpx('Activity Id,Date\n1,2020-04-15')).toBeNull()
    expect(parseGpx('<kml><Document/></kml>')).toBeNull()
    expect(parseGpx(runkeeper(seg(0, 1)))).toBeNull()
  })
})

describe('gpxRun', () => {
  it('builds a finished, imported run with the totals recorded runs get', () => {
    const parsed = parseGpx(runkeeper(seg(0, 10) + seg(20, 30)))!
    const { run, points } = gpxRun(parsed, 'r1')
    const totals = summarizeTrack(parsed.segments)
    expect(run).toEqual({
      id: 'r1',
      name: 'Running 4/15/20 11:56 am',
      status: 'finished',
      startedAt: T0,
      finishedAt: T0 + 29 * 5_000,
      // Two segments of 9 steps of 5 s; the gap between them is a pause
      elapsedMs: 2 * 45_000,
      segment: 1,
      segmentStartedAt: null,
      movingMs: totals.movingMs,
      distanceM: totals.distanceM,
      sessionId: null,
      recordingLostAt: null,
      source: 'gpx',
    })
    expect(run.distanceM).toBeGreaterThan(150)
    expect(points).toHaveLength(20)
    expect(points[9]!.segment).toBe(0)
    expect(points[10]!.segment).toBe(1)
  })
})

describe('collectGpx', () => {
  it('takes .gpx files, and the .gpx entries of a zip in any folder', async () => {
    const zip = zipSync({
      'export/Runkeeper runs/2020-04-17-122657.gpx': strToU8('B'),
      'export/Runkeeper runs/cardioActivities.csv': strToU8('csv'),
      'top.GPX': strToU8('C'),
    })
    const { gpx, unreadable } = await collectGpx([
      file('one.gpx', 'A'),
      file('export.zip', zip),
      file('notes.csv', 'ignored'),
    ])
    expect(gpx).toEqual([
      { name: 'one.gpx', text: 'A' },
      { name: 'export/Runkeeper runs/2020-04-17-122657.gpx', text: 'B' },
      { name: 'top.GPX', text: 'C' },
    ])
    expect(unreadable).toEqual([])
  })

  it('names a zip that cannot be opened or holds no GPX file', async () => {
    const empty = zipSync({ 'a.csv': strToU8('x') })
    const { gpx, unreadable } = await collectGpx([
      file('broken.zip', strToU8('not a zip')),
      file('csv-only.zip', empty),
    ])
    expect(gpx).toEqual([])
    expect(unreadable).toEqual(['broken.zip', 'csv-only.zip'])
  })
})

describe('importGpx', () => {
  const gpxAt = (t0: number) => runkeeper(seg(0, 10, t0), { time: t0 })

  it('imports each readable file and names the others', async () => {
    const { t, stored } = target()
    const progress = vi.fn<(done: number, total: number) => void>()
    const result = await importGpx(
      t,
      [
        { name: 'a.gpx', text: gpxAt(T0) },
        { name: 'bad.gpx', text: '<gpx>' },
        { name: 'b.gpx', text: gpxAt(T0 + 86_400_000) },
      ],
      progress,
      newId,
    )
    expect(result).toEqual({ added: 2, duplicates: 0, unreadable: ['bad.gpx'] })
    expect(stored.map((s) => s.run.startedAt)).toEqual([T0, T0 + 86_400_000])
    expect(stored.every((s) => s.run.source === 'gpx')).toBe(true)
    expect(progress).toHaveBeenLastCalledWith(3, 3)
  })

  it('skips a file that overlaps a run on the phone or one imported before it', async () => {
    const onPhone = gpxRun(parseGpx(gpxAt(T0))!, 'old').run
    const { t, stored } = target([onPhone])
    const result = await importGpx(
      t,
      [
        { name: 'again.gpx', text: gpxAt(T0 + 10_000) },
        { name: 'new.gpx', text: gpxAt(T0 + 3_600_000) },
        { name: 'copy.gpx', text: gpxAt(T0 + 3_600_000) },
      ],
      undefined,
      newId,
    )
    expect(result).toEqual({ added: 1, duplicates: 2, unreadable: [] })
    expect(stored).toHaveLength(1)
  })

  it('imports a run that only touches another one', async () => {
    const before = gpxRun(parseGpx(gpxAt(T0))!, 'old').run
    const { t } = target([before])
    // The run on the phone ends at T0 + 45 s; this one starts then
    const result = await importGpx(t, [{ name: 'next.gpx', text: gpxAt(T0 + 45_000) }])
    expect(result.added).toBe(1)
  })

  it("recognises this app's own export of a run that is on the phone", async () => {
    const points: TrackPoint[] = [0, 1, 2].map((i) => ({
      lat: 52 + i * 0.001,
      lon: 4,
      timestamp: T0 + 30_000 + i * 30_000,
    }))
    const recorded: RunRecord = {
      ...gpxRun(parseGpx(gpxAt(T0))!, 'rec').run,
      finishedAt: T0 + 120_000,
    }
    delete recorded.source
    const { t } = target([recorded])
    const result = await importGpx(t, [{ name: 'run.gpx', text: buildGpx(T0, [points]) }])
    expect(result).toEqual({ added: 0, duplicates: 1, unreadable: [] })
  })

  it('counts a run the database already holds as a duplicate', async () => {
    const { t } = target()
    vi.mocked(t.importRun).mockResolvedValueOnce(false)
    expect(await importGpx(t, [{ name: 'a.gpx', text: gpxAt(T0) }])).toMatchObject({
      added: 0,
      duplicates: 1,
    })
  })
})

describe('importResultText', () => {
  it('says what was imported, skipped and not readable', () => {
    expect(importResultText({ added: 1, duplicates: 0, unreadable: [] })).toBe('Imported 1 run')
    expect(importResultText({ added: 81, duplicates: 2, unreadable: ['x.gpx'] })).toBe(
      'Imported 81 runs, 2 already on this phone, 1 file not readable: x.gpx',
    )
    expect(
      importResultText({ added: 0, duplicates: 0, unreadable: ['a', 'b', 'c', 'd', 'e'] }),
    ).toBe('Imported 0 runs, 5 files not readable: a, b, c and 2 more')
  })

  it('says when there was nothing to import', () => {
    expect(importResultText({ added: 0, duplicates: 0, unreadable: [] })).toBe(
      'No GPX files found. Pick .gpx files or a zip that holds them.',
    )
  })
})

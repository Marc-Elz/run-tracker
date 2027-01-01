import { describe, expect, it, vi } from 'vitest'
import type { RunRecord, StoredPoint } from '../db/runRepository'
import { formatPace } from '../format'
import { gpxRun, parseGpx } from '../importGpx'
import { buildRunSummary, buildSplits, toSegments } from '../runSummary'
import { isoWithOffset, runRow, summaryCsv, summaryFileName, summaryJson } from '../summaryExport'

const START = new Date(2026, 11, 30, 7, 12, 5).getTime()

const run = (extra: Partial<RunRecord> = {}): RunRecord => ({
  id: 'r1',
  name: 'Secret loop, "home"',
  status: 'finished',
  startedAt: START,
  finishedAt: START + 3_120_000,
  elapsedMs: 3_005_900,
  segment: 0,
  segmentStartedAt: null,
  movingMs: 2_990_000,
  distanceM: 10_020,
  sessionId: null,
  recordingLostAt: null,
  ...extra,
})

const noPoints = async (): Promise<StoredPoint[]> => []
const parse = async (...args: Parameters<typeof summaryJson>) =>
  JSON.parse((await summaryJson(...args))!)

/**
 * A GPX track due north, a fix every 10 s: 1.2 km at 5:00 /km, a pause of 60 s, then 1.3 km at
 * 6:00 /km. So the splits are 5:00, 5:48 (200 m at 5:00, 800 m at 6:00) and 500 m at 6:00.
 */
function gpxFixture(): string {
  const M_PER_DEG = (6_371_000 * Math.PI) / 180
  const t0 = Date.UTC(2026, 11, 30, 6, 12)
  const trkseg = (fromM: number, meters: number, secPerKm: number, startS: number) => {
    const seconds = (meters / 1000) * secPerKm
    const times = Array.from({ length: Math.floor(seconds / 10) + 1 }, (_, i) => i * 10)
    if (times[times.length - 1] !== seconds) times.push(seconds)
    const points = times.map((s) => {
      const lat = 52 + (fromM + (s / secPerKm) * 1000) / M_PER_DEG
      const time = new Date(t0 + (startS + s) * 1000).toISOString()
      return `<trkpt lat="${lat.toFixed(9)}" lon="4"><ele>${s % 7}</ele><time>${time}</time></trkpt>`
    })
    return `<trkseg>${points.join('')}</trkseg>`
  }
  return `<gpx xmlns="http://www.topografix.com/GPX/1/1"><trk>${trkseg(0, 1200, 300, 0)}${trkseg(1200, 1300, 360, 420)}</trk></gpx>`
}

describe('runRow', () => {
  it("gives the app's time and pace, with the pauses only in elapsed_s", () => {
    expect(runRow(run())).toEqual({
      id: '2026-12-30-071205',
      start_time: isoWithOffset(START),
      activity: 'run',
      distance_km: 10.02,
      duration_s: 3005,
      moving_s: 2990,
      elapsed_s: 3120,
      avg_pace_s_per_km: 300,
    })
  })

  it('marks a bike ride', () => {
    expect(runRow(run({ activity: 'ride' })).activity).toBe('ride')
  })
})

describe('isoWithOffset', () => {
  it('writes local time with an offset that leads back to the same moment', () => {
    expect(isoWithOffset(START)).toMatch(/^2026-12-30T07:12:05[+-]\d{2}:\d{2}$/)
    expect(Date.parse(isoWithOffset(START))).toBe(START)
  })

  it.each([
    [-330, '+05:30'],
    [210, '-03:30'],
    [0, '+00:00'],
  ])('writes a zone of %i minutes as %s', (minutes, zone) => {
    const spy = vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(minutes)
    expect(isoWithOffset(START).slice(19)).toBe(zone)
    spy.mockRestore()
  })
})

describe('summaryCsv', () => {
  it('has a header and one row per run, in the given order, with version and units', () => {
    const lines = summaryCsv([run(), run({ startedAt: START + 86_400_000 })]).split('\n')
    expect(lines[0]).toBe(
      'id,start_time,activity,distance_km,duration_s,moving_s,elapsed_s,avg_pace_s_per_km,export_version,units',
    )
    expect(lines[1]).toBe(
      `2026-12-30-071205,${isoWithOffset(START)},run,10.02,3005,2990,3120,300,1,metric`,
    )
    expect(lines[2]).toContain('2026-12-31-071205')
    expect(lines.slice(3)).toEqual([''])
  })

  it('leaves an unknown value empty, never 0', () => {
    const row = summaryCsv([run({ distanceM: 4, finishedAt: null })]).split('\n')[1]!
    expect(row).toMatch(/,2990,,,1,metric$/)
  })

  it('keeps 100 runs within 15 KB', () => {
    const csv = summaryCsv(Array.from({ length: 100 }, () => run({ distanceM: 42_195 })))
    expect(new TextEncoder().encode(csv).length).toBeLessThanOrEqual(15 * 1024)
  })
})

describe('summaryJson', () => {
  it('gives the known pace and splits of a GPX track, as the run summary does', async () => {
    const { run: imported, points } = gpxRun(parseGpx(gpxFixture())!, 'gpx')
    const out = await parse([imported], async () => points)
    expect(out).toMatchObject({ export_version: 1, units: 'metric' })
    expect(out.runs[0]).toMatchObject({
      distance_km: 2.5,
      duration_s: 828,
      elapsed_s: 888,
      avg_pace_s_per_km: 331,
    })
    expect(out.runs[0].splits).toEqual([
      { km: 1, pace_s: 300 },
      { km: 2, pace_s: 348 },
      { km: 3, distance_km: 0.5, pace_s: 360 },
    ])

    const shown = buildSplits(toSegments(points, imported.segment))
    expect(out.runs[0].splits.map((s: { pace_s: number }) => formatPace(s.pace_s))).toEqual(
      shown.map((s) => formatPace(s.paceSecPerKm)),
    )
    expect(formatPace(out.runs[0].avg_pace_s_per_km)).toBe(
      formatPace(buildRunSummary(imported, points).avgPaceSecPerKm),
    )
  })

  it('leaves out unknown values, the coordinates and the name', async () => {
    const points = [{ lat: 52.123, lon: 4.567, timestamp: START, segment: 0 }]
    const short = run({ distanceM: 4, finishedAt: null })
    const text = (await summaryJson([short], async () => points))!
    const row = JSON.parse(text).runs[0]
    expect(row).not.toHaveProperty('avg_pace_s_per_km')
    expect(row).not.toHaveProperty('elapsed_s')
    expect(row.splits).toEqual([])
    expect(text).not.toMatch(/52\.123|4\.567|lat|lon|Secret/)
  })

  it('reports progress, and stops when asked', async () => {
    const runs = Array.from({ length: 25 }, () => run())
    const onProgress = vi.fn<(done: number, total: number) => void>()
    expect((await parse(runs, noPoints, { onProgress })).runs).toHaveLength(25)
    expect(onProgress.mock.calls).toEqual([
      [10, 25],
      [20, 25],
    ])

    let asked = 0
    const loadPoints = vi.fn<typeof noPoints>(noPoints)
    expect(await summaryJson(runs, loadPoints, { stopped: () => ++asked > 3 })).toBeNull()
    expect(loadPoints).toHaveBeenCalledTimes(3)
  })

  it('fails as a whole when a run cannot be read', async () => {
    await expect(
      summaryJson([run()], async () => {
        throw new Error('db')
      }),
    ).rejects.toThrow('db')
  })
})

describe('summaryFileName', () => {
  it('has the local time and the format', () => {
    expect(summaryFileName(START, 'csv')).toBe('run-summary-2026-12-30-071205.csv')
    expect(summaryFileName(START, 'json')).toBe('run-summary-2026-12-30-071205.json')
  })
})

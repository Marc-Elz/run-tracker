import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMemoryRunRepository } from '@/lib/db/memoryRunRepository'
import type { RunRecord } from '@/lib/db/runRepository'
import type { TrackPoint } from '@/lib/geo'
import { paceSecPerKm } from '@/lib/runStats'
import { EFFORT_ALGO, loadRunEfforts, runEffort } from '../runEffort'

const RUN = 2.7
const WALK = 1.4

/** A track going north, a fix every 5 s: [metres per second, seconds] per block */
function track(blocks: [number, number][], from = 0): TrackPoint[] {
  const points: TrackPoint[] = [{ lat: 53, lon: 6, timestamp: from }]
  let metres = 0
  let seconds = 0
  for (const [speed, length] of blocks) {
    for (let s = 5; s <= length; s += 5) {
      metres += speed * 5
      seconds += 5
      points.push({ lat: 53 + metres / 111_195, lon: 6, timestamp: from + seconds * 1000 })
    }
  }
  return points
}

const minutes = (ms: number) => ms / 60_000

describe('runEffort (#266)', () => {
  it('leaves the walking out of the time and distance', () => {
    const e = runEffort([
      track([
        [WALK, 300],
        [RUN, 300],
        [WALK, 120],
        [RUN, 180],
        [WALK, 300],
      ]),
    ])
    expect(minutes(e.runningMs)).toBeCloseTo(8, 0)
    expect(minutes(e.longestMs)).toBeCloseTo(5, 0)
    // The pace of the running, not of the whole run
    expect(paceSecPerKm(e.runningMs, e.runningM)).toBeGreaterThan(365)
    expect(paceSecPerKm(e.runningMs, e.runningM)).toBeLessThan(385)
  })

  it('gives short intervals the same pace as a steady run at that speed', () => {
    const steady = runEffort([track([[RUN, 1200]])])
    const intervals = runEffort([
      track(
        Array.from({ length: 8 }, () => [
          [RUN, 60],
          [WALK, 60],
        ]).flat() as [number, number][],
      ),
    ])
    const pace = (e: typeof steady) => paceSecPerKm(e.runningMs, e.runningM)!
    expect(Math.abs(pace(intervals) - pace(steady))).toBeLessThan(5)
  })

  it('goes on over one slow spot, but ends at a longer walk', () => {
    const withWalk = (seconds: number) =>
      minutes(
        runEffort([
          track([
            [RUN, 595],
            [WALK, seconds],
            [RUN, 600],
            [WALK, 300],
          ]),
        ]).longestMs,
      )
    expect(withWalk(30)).toBeGreaterThan(20)
    expect(withWalk(60)).toBeLessThan(11)
  })

  it('does not count the slow spot itself as running', () => {
    const e = runEffort([
      track([
        [RUN, 595],
        [WALK, 30],
        [RUN, 600],
        [WALK, 300],
      ]),
    ])
    expect(e.runningMs).toBeLessThan(e.longestMs)
  })

  it('ends at a pause, however short', () => {
    // 7 minutes, 10 seconds of pause, 5 minutes
    const e = runEffort([track([[RUN, 420]]), track([[RUN, 300]], 430_000)])
    expect(minutes(e.longestMs)).toBe(7)
    expect(minutes(e.runningMs)).toBe(12)
  })

  it('cuts at a pause in the middle of a cell and at every one of several', () => {
    const e = runEffort([
      track([[RUN, 130]]),
      track([[RUN, 250]], 200_000),
      [],
      track([[RUN, 65]], 600_000),
    ])
    expect(e.longestMs).toBe(250_000)
  })

  it('is nothing for a walk or a recording too short to tell', () => {
    const none = { runningMs: 0, runningM: 0, longestMs: 0 }
    expect(runEffort([track([[WALK, 900]])])).toEqual(none)
    expect(runEffort([track([[RUN, 120]])])).toEqual(none)
    expect(runEffort([])).toEqual(none)
  })
})

describe('loadRunEfforts (#266)', () => {
  afterEach(() => vi.restoreAllMocks())

  const run = (id: string): RunRecord => ({
    id,
    name: null,
    status: 'finished',
    startedAt: 1,
    finishedAt: 2,
    elapsedMs: 600_000,
    segment: 0,
    segmentStartedAt: null,
    movingMs: 600_000,
    distanceM: 1620,
    sessionId: null,
    recordingLostAt: null,
  })
  async function seed(...ids: string[]) {
    const repo = createMemoryRunRepository()
    const points = track([[RUN, 600]]).map((p) => ({ ...p, segment: 0 }))
    for (const id of ids) await repo.importRun(run(id), points)
    return { repo, runs: ids.map(run) }
  }

  it('works a run out once and reads it from the store afterwards', async () => {
    const { repo, runs } = await seed('a')
    const loadPoints = vi.spyOn(repo, 'loadPoints')
    const first = await loadRunEfforts(repo, runs)
    expect(first.efforts.get('a')).toMatchObject({ runningMs: 600_000, longestMs: 600_000 })
    expect((await loadRunEfforts(repo, runs)).efforts).toEqual(first.efforts)
    expect(loadPoints).toHaveBeenCalledTimes(1)
  })

  it('makes a result again that older rules made', async () => {
    const { repo, runs } = await seed('a')
    const old = { runId: 'a', algo: EFFORT_ALGO - 1, runningMs: 1, runningM: 1, longestMs: 1 }
    await repo.saveEffort(old)
    const { efforts } = await loadRunEfforts(repo, runs)
    expect(efforts.get('a')).toMatchObject({ algo: EFFORT_ALGO, runningMs: 600_000 })
    expect((await repo.readEfforts())[0]!.algo).toBe(EFFORT_ALGO)
  })

  it('counts a run that can not be read and tries it again next time', async () => {
    const { repo, runs } = await seed('a', 'b')
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(repo, 'loadPoints').mockRejectedValueOnce(new Error('disk'))
    const first = await loadRunEfforts(repo, runs)
    expect([first.failed, first.efforts.size]).toEqual([1, 1])
    const second = await loadRunEfforts(repo, runs)
    expect([second.failed, second.efforts.size]).toEqual([0, 2])
  })

  it('stops when the screen is left, keeping what is done', async () => {
    const { repo, runs } = await seed('a', 'b', 'c')
    let asked = 0
    await loadRunEfforts(repo, runs, { stopped: () => ++asked > 2 })
    expect(await repo.readEfforts()).toHaveLength(2)
  })
})

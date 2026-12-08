import { describe, expect, it } from 'vitest'
import type { TrackPoint } from '../geo'
import {
  acceptedPoints,
  MAX_ACCURACY_M,
  paceSecPerKm,
  step,
  summarizeTrack,
  windowPaceSecPerKm,
} from '../runStats'

// Due north along a meridian: 0.0001 degrees of latitude is ~11.1 m
const M_PER_UNIT = 11.1195
const at = (seconds: number, units: number, accuracy = 5): TrackPoint => ({
  lat: 52 + units * 0.0001,
  lon: 4,
  timestamp: seconds * 1000,
  accuracy,
})

/** Steady run: one fix every `every` seconds, `units` of latitude per fix */
const steady = (count: number, every = 4, units = 1, from = 0) =>
  Array.from({ length: count }, (_, i) => at(from + i * every, i * units))

describe('step', () => {
  it('accepts the first accurate fix of a segment without distance', () => {
    expect(step(null, at(0, 0))).toEqual({ accepted: true, meters: 0, movingMs: 0 })
  })

  it('rejects fixes with poor accuracy, even the first one', () => {
    expect(step(null, at(0, 0, MAX_ACCURACY_M + 1)).accepted).toBe(false)
    expect(step(at(0, 0), at(4, 1, 50)).accepted).toBe(false)
  })

  it('accepts fixes with unknown accuracy', () => {
    const { accuracy: _, ...noAccuracy } = at(4, 1)
    expect(step(at(0, 0), noAccuracy).accepted).toBe(true)
  })

  it('rejects a jump that implies more than 30 km/h', () => {
    // ~111 m in 4 s is ~100 km/h
    expect(step(at(0, 0), at(4, 10)).accepted).toBe(false)
  })

  it('rejects jitter closer than the minimum step and out-of-order fixes', () => {
    expect(step(at(0, 0), at(1, 0.2)).accepted).toBe(false)
    expect(step(at(4, 0), at(4, 1)).accepted).toBe(false)
    expect(step(at(4, 0), at(2, 1)).accepted).toBe(false)
  })

  it('counts a running step as moving time and a slow drift as standing still', () => {
    expect(step(at(0, 0), at(4, 1))).toMatchObject({
      accepted: true,
      meters: expect.closeTo(M_PER_UNIT, 1),
      movingMs: 4000,
    })
    // 11 m over 60 s at a traffic light: distance counts, time does not
    expect(step(at(0, 0), at(60, 1))).toMatchObject({ accepted: true, movingMs: 0 })
  })
})

describe('summarizeTrack', () => {
  // Position in metres due north, for walking speeds
  const walkAt = (seconds: number, meters: number): TrackPoint => at(seconds, meters / M_PER_UNIT)

  it('counts a slow walk at 0.9-1.1 m/s as moving time in full (#195)', () => {
    // A fix every 6 s, alternating 5.4 m (0.9 m/s) and 6.6 m (1.1 m/s), for a minute
    let meters = 0
    const walk = Array.from({ length: 11 }, (_, i) => {
      if (i > 0) meters += i % 2 ? 5.4 : 6.6
      return walkAt(i * 6, meters)
    })
    const { distanceM, movingMs } = summarizeTrack([walk])
    expect(distanceM).toBeCloseTo(60, 0)
    expect(movingMs).toBe(60_000)
  })

  it('adds no moving time for drift or for the step that ends a long stand (#195)', () => {
    // 6 m in 15 s (0.4 m/s) of drift, a 30 s stand then 5.5 m on, then walking at 1 m/s
    const track = [
      walkAt(0, 0),
      walkAt(15, 6),
      walkAt(45, 11.5),
      walkAt(51, 17.5),
      walkAt(57, 23.5),
    ]
    const { distanceM, movingMs } = summarizeTrack([track])
    expect(distanceM).toBeCloseTo(23.5, 0)
    expect(movingMs).toBe(12_000)
  })

  it('is zero for no points or a single point', () => {
    expect(summarizeTrack([])).toEqual({ distanceM: 0, movingMs: 0 })
    expect(summarizeTrack([[]])).toEqual({ distanceM: 0, movingMs: 0 })
    expect(summarizeTrack([[at(0, 0)]])).toEqual({ distanceM: 0, movingMs: 0 })
  })

  it('is zero when every fix is inaccurate', () => {
    const track = steady(10).map((p) => ({ ...p, accuracy: 100 }))
    expect(summarizeTrack([track])).toEqual({ distanceM: 0, movingMs: 0 })
  })

  it('sums a steady run', () => {
    const { distanceM, movingMs } = summarizeTrack([steady(11)])
    expect(distanceM).toBeCloseTo(10 * M_PER_UNIT, 0)
    expect(movingMs).toBe(40_000)
  })

  it('skips a jump without losing the distance around it', () => {
    const track = steady(11)
    track[5] = { ...track[5]!, lat: track[5]!.lat + 0.01 } // ~1.1 km off
    expect(summarizeTrack([track]).distanceM).toBeCloseTo(10 * M_PER_UNIT, 0)
  })

  it('skips inaccurate fixes but keeps the distance to the next good one', () => {
    const track = steady(11)
    track[5] = { ...track[5]!, accuracy: 80 }
    expect(summarizeTrack([track])).toMatchObject({ movingMs: 40_000 })
    expect(summarizeTrack([track]).distanceM).toBeCloseTo(10 * M_PER_UNIT, 0)
  })

  it('does not count standing still as moving time or jitter as distance', () => {
    const before = steady(6) // 0..20 s, 5 units
    // 60 s at a traffic light: fixes wander within a couple of metres
    const waiting = Array.from({ length: 60 }, (_, i) => at(21 + i, 5 + (i % 2) * 0.2))
    const after = Array.from({ length: 5 }, (_, i) => at(84 + i * 4, 6 + i))
    const { distanceM, movingMs } = summarizeTrack([[...before, ...waiting, ...after]])
    expect(distanceM).toBeCloseTo(10 * M_PER_UNIT, 0)
    // 20 s before + 16 s after; the 64 s from the last fix before the light to the first after is not moving
    expect(movingMs).toBe(36_000)
  })

  it('does not bridge a pause between segments', () => {
    const first = steady(6) // ends at 5 units
    const second = Array.from({ length: 6 }, (_, i) => at(100 + i * 4, 50 + i)) // resumes far away
    const { distanceM, movingMs } = summarizeTrack([first, second])
    expect(distanceM).toBeCloseTo(10 * M_PER_UNIT, 0)
    expect(movingMs).toBe(40_000)
  })
})

describe('a bad first fix (#178)', () => {
  // As on the device: the first fix 176 m off with 20 m accuracy, the real ones 0.3-1 s later
  const bad = at(0, 16, 20)
  const standing = [at(0.3, 0), at(1.3, 0.1), at(2.3, 0), at(3.3, 0.1)]

  it('is dropped once 3 fixes agree without it, and the segment starts at the oldest of them', () => {
    expect(acceptedPoints([bad, ...standing])).toEqual([standing[0]])
  })

  it('stays the anchor while fewer than 3 agree', () => {
    expect(acceptedPoints([bad, ...standing.slice(0, 2)])).toEqual([bad])
  })

  it('costs no distance once the run moves on', () => {
    const running = [at(7.3, 1), at(11.3, 2), at(15.3, 3)]
    const { distanceM, movingMs } = summarizeTrack([[bad, ...standing, ...running]])
    expect(distanceM).toBeCloseTo(3 * M_PER_UNIT, 0)
    expect(movingMs).toBe(15_000) // 7 s from the last standing fix, then 2 x 4 s
  })

  it('counts the distance between the agreeing fixes', () => {
    // Already running at 11 m per 4 s when the real fixes come in
    const moving = [at(1, 0), at(5, 1), at(9, 2)]
    expect(acceptedPoints([bad, ...moving])).toEqual(moving)
    expect(summarizeTrack([[bad, ...moving]]).distanceM).toBeCloseTo(2 * M_PER_UNIT, 0)
  })

  it('needs the rejected fixes to agree with each other', () => {
    // Jumping between two far-apart spots: nothing to trust over the first fix
    const jumping = [at(1, 16), at(2, -16), at(3, 16), at(4, -16)]
    expect(acceptedPoints([at(0, 0), ...jumping])).toEqual([at(0, 0)])
  })

  it('ignores inaccurate fixes between the agreeing ones', () => {
    const noisy = [standing[0]!, at(0.8, 40, 60), standing[1]!, standing[2]!]
    expect(acceptedPoints([bad, ...noisy])).toEqual([standing[0]])
  })

  it('does not apply mid-run: a jump after the second accepted fix is still dropped', () => {
    const start = steady(3) // 0, 1, 2 units
    const jump = [at(9, 30), at(10, 30), at(11, 30)]
    const used = acceptedPoints([...start, ...jump, at(12, 3)])
    expect(used).toEqual([...start, at(12, 3)])
  })
})

describe('paceSecPerKm', () => {
  it('is null below the minimum distance or without time', () => {
    expect(paceSecPerKm(60_000, 5)).toBeNull()
    expect(paceSecPerKm(0, 1000)).toBeNull()
  })

  it('is seconds per km', () => {
    expect(paceSecPerKm(330_000, 1000)).toBe(330)
  })
})

describe('windowPaceSecPerKm', () => {
  it('only uses fixes inside the window', () => {
    const track = steady(11) // 4 s per 11.1 m -> ~360 s/km
    expect(windowPaceSecPerKm(track, 20_000, 5)).toBeCloseTo(4 / (M_PER_UNIT / 1000), -1)
    expect(windowPaceSecPerKm(track, 40_000, 5)).toBeNull() // one fix left
  })
})

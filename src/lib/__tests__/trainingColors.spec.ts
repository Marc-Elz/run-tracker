import { describe, expect, it } from 'vitest'
import type { ProgramSession, SessionType } from '@/lib/training'
import {
  familyRamp,
  filterOptions,
  filterRuns,
  isColorFamily,
  isFiltered,
  leastUsedFamily,
  NO_FILTER,
  NO_PROGRAM,
  NO_PROGRAM_COLOR,
  oklchToHex,
  placeAndType,
  runColors,
  sessionColor,
  toggled,
  type ColorFamily,
} from '../trainingColors'

const session = (
  id: string,
  programId: string,
  week: number,
  position: number,
  type: SessionType = 'easy',
): ProgramSession => ({ id, programId, week, position, type, title: '', notes: null })

describe('oklchToHex', () => {
  it('gives black, white and grey', () => {
    expect(oklchToHex(0, 0, 0)).toBe('#000000')
    expect(oklchToHex(1, 0, 0)).toBe('#ffffff')
    expect(oklchToHex(0.5, 0, 123)).toBe('#636363')
  })

  it('clamps colours outside sRGB instead of wrapping them', () => {
    expect(oklchToHex(0.9, 0.4, 30)).toMatch(/^#[0-9a-f]{6}$/)
  })
})

describe('sessionColor', () => {
  // How Chromium draws the #210 mock's oklch() colours on an sRGB canvas: the hex values must
  // look the same as what the scheme was chosen from, out-of-gamut light ends included
  const mock: [ColorFamily, number, string][] = [
    [0, 0, '#50fcea'],
    [0, 2, '#00c3e5'],
    [1, 0, '#ffb5d1'],
    [1, 2, '#f98b6f'],
    [1, 4, '#b86b00'],
    [2, 0, '#c3d6ff'],
    [2, 4, '#b25ca1'],
    [3, 0, '#fbdd67'],
    [3, 3, '#65ab55'],
    [3, 4, '#1c985a'],
  ]
  it.each(mock)('family %i, session %i of 5 is %s', (family, index, hex) => {
    expect(sessionColor(family, index, 5)).toBe(hex)
  })

  it('puts a single session in the middle of the ramp', () => {
    expect(sessionColor(1, 0, 1)).toBe(sessionColor(1, 2, 5))
  })

  it('steps from light to dark', () => {
    const lum = (hex: string) =>
      [1, 3, 5].reduce((sum, i) => sum + parseInt(hex.slice(i, i + 2), 16), 0)
    for (const f of [0, 1, 2, 3] as ColorFamily[]) {
      const ramp = [0, 1, 2, 3, 4].map((i) => lum(sessionColor(f, i, 5)))
      expect(ramp).toEqual([...ramp].sort((a, b) => b - a))
    }
  })

  it('gives a ramp of first, middle and last', () => {
    expect(familyRamp(2)).toEqual([0, 1, 2].map((i) => sessionColor(2, i, 3)))
  })
})

describe('colour families', () => {
  it('knows a family', () => {
    expect([0, 1, 2, 3].every(isColorFamily)).toBe(true)
    expect([-1, 4, 1.5, '1', null, undefined, NaN].some(isColorFamily)).toBe(false)
  })

  it('picks the least-used family, the lowest on a tie', () => {
    expect(leastUsedFamily([])).toBe(0)
    expect(leastUsedFamily([0])).toBe(1)
    expect(leastUsedFamily([0, 1, 2])).toBe(3)
    expect(leastUsedFamily([0, 1, 2, 3])).toBe(0)
    expect(leastUsedFamily([0, 0, 1, 2, 3, 3])).toBe(1)
  })
})

describe('runColors', () => {
  const programs = [
    { id: 'p', colorFamily: 1 as ColorFamily },
    { id: 'q', colorFamily: 3 as ColorFamily },
  ]
  // Program p: week 1 has a rest day between two runs, week 2 one run; listed out of order
  const sessions = [
    session('w2a', 'p', 2, 0, 'long'),
    session('w1b', 'p', 1, 5, 'intervals'),
    session('w1rest', 'p', 1, 3, 'rest'),
    session('w1a', 'p', 1, 1),
    session('only', 'q', 1, 0, 'tempo'),
    session('orphan', 'gone', 1, 0),
  ]
  const colors = runColors(
    [
      { id: 'r1', sessionId: 'w1a' },
      { id: 'r2', sessionId: 'w1b' },
      { id: 'r3', sessionId: 'w2a' },
      { id: 'redo', sessionId: 'w1a' },
      { id: 'rest', sessionId: 'w1rest' },
      { id: 'q1', sessionId: 'only' },
      { id: 'free', sessionId: null },
      { id: 'deleted', sessionId: 'no-such-session' },
      { id: 'orphaned', sessionId: 'orphan' },
    ],
    sessions,
    programs,
  )

  it('orders sessions by week, then position, skipping rest days', () => {
    expect(colors.get('r1')).toEqual({
      color: sessionColor(1, 0, 3),
      programId: 'p',
      label: 'W1 S1',
      type: 'easy',
    })
    expect(colors.get('r2')).toMatchObject({ color: sessionColor(1, 1, 3), label: 'W1 S2' })
    expect(colors.get('r3')).toMatchObject({ color: sessionColor(1, 2, 3), label: 'W2 S1' })
  })

  it('gives every run of a session the same colour', () => {
    expect(colors.get('redo')).toEqual(colors.get('r1'))
  })

  it('gives a run linked to a rest day the middle colour and its own label', () => {
    expect(colors.get('rest')).toEqual({
      color: sessionColor(1, 1, 3),
      programId: 'p',
      label: 'W1 S2',
      type: 'rest',
    })
  })

  it('uses the middle of the ramp for a program with one session', () => {
    expect(colors.get('q1')).toMatchObject({ color: sessionColor(3, 0, 1), label: 'W1 S1' })
  })

  it('draws runs without a session, or whose session or program is gone, grey', () => {
    for (const id of ['free', 'deleted', 'orphaned']) expect(colors.get(id)).toEqual(NO_PROGRAM)
    expect(NO_PROGRAM.color).toBe(NO_PROGRAM_COLOR)
  })

  it('names the place and kind of a run in a program, and nothing without one (#181)', () => {
    expect(placeAndType(colors.get('r3')!)).toBe('W2 S1 · Long')
    expect(placeAndType(NO_PROGRAM)).toBeNull()
  })

  describe('filter', () => {
    const ids = ['r1', 'r2', 'r3', 'redo', 'rest', 'q1', 'free', 'deleted', 'orphaned']

    const only = (programs: (string | null)[], types: SessionType[] = []) =>
      filterRuns(ids, colors, { programs, types })

    it('keeps everything without a filter', () => {
      expect(filterRuns(ids, colors, NO_FILTER)).toEqual(ids)
      expect(isFiltered(NO_FILTER)).toBe(false)
      expect(isFiltered({ programs: [], types: ['easy'] })).toBe(true)
    })

    it('keeps the runs of any of the programs, "No program" included', () => {
      expect(only(['q'])).toEqual(['q1'])
      expect(only(['q', 'p'])).toEqual(['r1', 'r2', 'r3', 'redo', 'rest', 'q1'])
      expect(only([null])).toEqual(['free', 'deleted', 'orphaned'])
      expect(only(['q', null])).toEqual(['q1', 'free', 'deleted', 'orphaned'])
    })

    it('keeps the runs of any of the types, and combines types with programs', () => {
      expect(only([], ['easy'])).toEqual(['r1', 'redo'])
      expect(only([], ['easy', 'tempo'])).toEqual(['r1', 'redo', 'q1'])
      expect(only(['p'], ['easy', 'tempo'])).toEqual(['r1', 'redo'])
      // Runs without a program have no type, so a type filter leaves them out
      expect(only([null], ['easy'])).toEqual([])
    })

    it('counts a run it has no colour for as "No program"', () => {
      expect(filterRuns(['unknown'], colors, { programs: [null], types: [] })).toEqual(['unknown'])
    })

    it('adds an item to a list or takes it out', () => {
      expect(toggled(['a'], 'b')).toEqual(['a', 'b'])
      expect(toggled(['a', 'b'], 'a')).toEqual(['b'])
      expect(toggled<string | null>([], null)).toEqual([null])
    })

    it('only offers choices that keep runs', () => {
      const named = [
        { id: 'q', name: 'Ten K', colorFamily: 3 as ColorFamily },
        { id: 'empty', name: 'Not started', colorFamily: 0 as ColorFamily },
        { id: 'p', name: 'Half', colorFamily: 1 as ColorFamily },
      ]
      expect(filterOptions(ids, colors, named)).toEqual({
        programs: [
          { id: 'q', name: 'Ten K', family: 3, count: 1 },
          { id: 'p', name: 'Half', family: 1, count: 5 },
        ],
        types: [
          { type: 'easy', label: 'Easy', count: 2 },
          { type: 'long', label: 'Long', count: 1 },
          { type: 'intervals', label: 'Intervals', count: 1 },
          { type: 'tempo', label: 'Tempo', count: 1 },
          { type: 'rest', label: 'Rest', count: 1 },
        ],
        none: 3,
      })
      expect(filterOptions(['free'], colors, named)).toEqual({ programs: [], types: [], none: 1 })
    })
  })
})

import { describe, expect, it } from 'vitest'
import { fitSessions, goodFit, linkRows, suggestions, type LinkSession } from '../linkRuns'
import type { Shape } from '../runShape'

/** "RRRWWW": a letter per minute */
const shape = (text: string): Shape => [...text].flatMap((c) => Array<boolean>(3).fill(c === 'R'))

const A = { id: 'a', shape: shape('RWWRWWRWW') }
const B = { id: 'b', shape: shape('RWWRWWRWW') } // the same steps as a
const C = { id: 'c', shape: shape('RRRWWWRRRWWW') }
const D = { id: 'd', shape: null } // a distance session
const sessions: LinkSession[] = [A, B, C, D]

const runs = (...ids: (string | [string, string])[]) =>
  ids.map((r) =>
    typeof r === 'string' ? { id: r, sessionId: null } : { id: r[0], sessionId: r[1] },
  )
const none = new Map()
const next = (rows: ReturnType<typeof linkRows>) => rows.map((r) => [r.runId, r.next])

describe('next in order', () => {
  it('starts at the first session without a run, and follows the choices', () => {
    expect(next(linkRows(runs('1', '2', '3'), sessions, none, none))).toEqual([
      ['1', 'a'],
      ['2', 'a'],
      ['3', 'a'],
    ])
    const rows = linkRows(runs('1', '2', '3'), sessions, new Map([['1', 'a']]), none)
    expect(next(rows).slice(1)).toEqual([
      ['2', 'b'],
      ['3', 'b'],
    ])
    expect(rows[0]!.chosen).toBe('a')
  })

  it('continues after a repeat, a missed session and a restart, keeping the choices made', () => {
    const choices = new Map([
      ['1', 'a'],
      ['2', 'a'], // again
      ['4', 'c'], // b missed
      ['6', 'a'], // started over
    ])
    const rows = linkRows(runs('1', '2', '3', '4', '5', '6', '7'), sessions, choices, none)
    expect(rows.map((r) => r.chosen)).toEqual(['a', 'a', null, 'c', null, 'a', null])
    expect(rows[2]!.next).toBe('b')
    expect(rows[4]!.next).toBe('d')
    expect(rows[6]!.next).toBe('b')
  })

  it('follows runs linked before, which are no rows themselves; other programs are ignored', () => {
    const rows = linkRows(runs(['0', 'b'], ['x', 'other'], '1'), sessions, none, none)
    expect(next(rows)).toEqual([['1', 'c']])
  })

  it('has no next after the last session, or when every session has a run', () => {
    expect(linkRows(runs(['0', 'd'], '1'), sessions, none, none)[0]!.next).toBeNull()
    const all = runs('1', ['2', 'a'], ['3', 'b'], ['4', 'c'], ['5', 'd'])
    expect(linkRows(all, sessions, none, none)[0]!.next).toBeNull()
  })
})

describe('best fits', () => {
  const fits = fitSessions(shape('WWRWWRWWRWWWWW'), sessions)
  const row = (all: ReturnType<typeof runs>, choices = none) =>
    linkRows(all, sessions, choices, new Map([['1', fits]])).find((r) => r.runId === '1')!

  it('ranks the sessions with a shape, and leaves the others out', () => {
    expect(row(runs('1')).best).toEqual(['a', 'b', 'c'])
  })

  it('puts the next in order first among equal fits, then a session without a run', () => {
    expect(row(runs(['0', 'a'], '1')).best[0]).toBe('b')
    // c was last, so d is next: neither a nor b, and only b has no run yet
    expect(row(runs(['y', 'a'], ['0', 'c'], '1')).best[0]).toBe('b')
  })

  it('leaves walk sessions to the order: they fit a walk equally well', () => {
    const walks = [
      { id: 'w30', shape: shape('W'.repeat(30)) },
      { id: 'w40', shape: shape('W'.repeat(40)) },
    ]
    const walked = fitSessions(shape('W'.repeat(45)), walks)
    expect(walked.get('w30')).toBe(walked.get('w40'))
    const rows = linkRows(runs(['0', 'w30'], '1'), walks, none, new Map([['1', walked]]))
    expect(rows[0]!.best[0]).toBe('w40')
    expect(goodFit(rows[0]!, walked, walks)).toBeNull()
  })

  it('fills in only a good fit', () => {
    expect(goodFit(row(runs('1')), fits, sessions)).toBe('a')
    const poor = fitSessions(shape('RRRRRRRRRRRR'), sessions)
    const rows = linkRows(runs('1'), sessions, none, new Map([['1', poor]]))
    expect(rows[0]!.best).toHaveLength(3)
    expect(goodFit(rows[0]!, poor, sessions)).toBeNull()
    expect(goodFit({ runId: '1', chosen: null, next: 'a', best: [] }, null, sessions)).toBeNull()
  })

  it('suggests the next in order, then the patterns, a session once', () => {
    expect(suggestions(row(runs(['0', 'b'], '1')), fits, 1)).toEqual([
      { sessionId: 'c', next: true, fit: 'weak' },
      { sessionId: 'a', next: false, fit: 'good' },
    ])
    expect(suggestions(row(runs('1')), fits, 1)).toEqual([
      { sessionId: 'a', next: true, fit: 'good' },
    ])
    const last = row(runs(['0', 'c'], '1'))
    expect(suggestions(last, fits, 0)).toEqual([{ sessionId: 'd', next: true, fit: null }])
    expect(suggestions({ ...last, next: null, best: [] }, null, 1)).toEqual([])
  })
})

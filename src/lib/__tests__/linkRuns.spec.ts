import { describe, expect, it } from 'vitest'
import { linkRows } from '../linkRuns'

/** Program order; d stands for any session, a distance run included */
const sessions = ['a', 'b', 'c', 'd']

const runs = (...ids: (string | [string, string])[]) =>
  ids.map((r) =>
    typeof r === 'string' ? { id: r, sessionId: null } : { id: r[0], sessionId: r[1] },
  )
const none = new Map<string, string>()
const next = (rows: ReturnType<typeof linkRows>) => rows.map((r) => [r.runId, r.next])

describe('next in order', () => {
  it('starts at the first session without a run, and follows the choices', () => {
    expect(next(linkRows(runs('1', '2', '3'), sessions, none))).toEqual([
      ['1', 'a'],
      ['2', 'a'],
      ['3', 'a'],
    ])
    const rows = linkRows(runs('1', '2', '3'), sessions, new Map([['1', 'a']]))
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
    const rows = linkRows(runs('1', '2', '3', '4', '5', '6', '7'), sessions, choices)
    expect(rows.map((r) => r.chosen)).toEqual(['a', 'a', null, 'c', null, 'a', null])
    expect(rows[2]!.next).toBe('b')
    expect(rows[4]!.next).toBe('d')
    expect(rows[6]!.next).toBe('b')
  })

  it('follows runs linked before, which are no rows themselves; other programs are ignored', () => {
    const rows = linkRows(runs(['0', 'b'], ['x', 'other'], '1'), sessions, none)
    expect(next(rows)).toEqual([['1', 'c']])
  })

  it('has no next after the last session, or when every session has a run', () => {
    expect(linkRows(runs(['0', 'd'], '1'), sessions, none)[0]!.next).toBeNull()
    const all = runs('1', ['2', 'a'], ['3', 'b'], ['4', 'c'], ['5', 'd'])
    expect(linkRows(all, sessions, none)[0]!.next).toBeNull()
  })
})

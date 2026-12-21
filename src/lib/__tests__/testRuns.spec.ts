import { describe, expect, it } from 'vitest'
import { keepByTestMode, realRuns } from '../testRuns'

describe('test runs (#249)', () => {
  it('leaves test runs out of the real runs', () => {
    expect(realRuns([{ id: 'a' }, { id: 'b', test: true as const }])).toEqual([{ id: 'a' }])
  })

  it('hides, includes or keeps only test runs, in the given order', () => {
    const tests = new Set(['b'])
    expect(keepByTestMode(['c', 'b', 'a'], tests, 'hide')).toEqual(['c', 'a'])
    expect(keepByTestMode(['c', 'b', 'a'], tests, 'include')).toEqual(['c', 'b', 'a'])
    expect(keepByTestMode(['c', 'b', 'a'], tests, 'only')).toEqual(['b'])
  })
})

import { describe, expect, it } from 'vitest'
import { formatBuildInfo } from '../buildInfo'

const info: BuildInfo = { version: '0.1.0', commit: '50abc0f', branch: 'main', dirty: false }

describe('formatBuildInfo', () => {
  it('shows version, commit and branch', () => {
    expect(formatBuildInfo(info)).toBe('0.1.0 · 50abc0f · main')
  })

  it('marks a build with uncommitted changes', () => {
    expect(formatBuildInfo({ ...info, dirty: true })).toBe(
      '0.1.0 · 50abc0f · main · uncommitted changes',
    )
  })

  it('leaves the branch out when no branch points at the commit', () => {
    expect(formatBuildInfo({ ...info, branch: null })).toBe('0.1.0 · 50abc0f')
  })

  it('says so when built without git', () => {
    expect(formatBuildInfo({ ...info, commit: null, branch: null })).toBe('0.1.0 · commit unknown')
  })
})

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryRunRepository } from '@/lib/db/memoryRunRepository'
import type { RunRecord, StoredPoint } from '@/lib/db/runRepository'
import { useRunStore } from '@/stores/run'
import ExportSummarySheet from '../ExportSummarySheet.vue'

const share = vi.hoisted(() => ({
  shareFile: vi.fn<(name: string, text: string, type: string) => Promise<null>>(async () => null),
  copyText: vi.fn<(text: string) => Promise<void>>(async () => {}),
}))
vi.mock('@/lib/shareRun', () => share)

const run = (id: string): RunRecord => ({
  id,
  name: null,
  status: 'finished',
  startedAt: Date.UTC(2026, 11, 30, 7, 12),
  finishedAt: Date.UTC(2026, 11, 30, 7, 42),
  elapsedMs: 1_800_000,
  segment: 0,
  segmentStartedAt: null,
  movingMs: 1_800_000,
  distanceM: 5000,
  sessionId: null,
  recordingLostAt: null,
})

function open(loadPoints: () => Promise<StoredPoint[]> = async () => []) {
  useRunStore().useRepository({ ...createMemoryRunRepository(), loadPoints })
  const wrapper = mount(ExportSummarySheet, { props: { runs: [run('a'), run('b')] } })
  const button = (label: string) => wrapper.findAll('button').find((b) => b.text() === label)!
  return { wrapper, button }
}

describe('ExportSummarySheet', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('shares a CSV file of every run, and copies the same text', async () => {
    const { wrapper, button } = open()
    expect(wrapper.text()).toContain('2 runs')
    await button('Share').trigger('click')
    await flushPromises()
    const [name, text, type] = share.shareFile.mock.calls[0]!
    expect(name).toMatch(/\.csv$/)
    expect(type).toBe('text/csv')
    expect(text.trim().split('\n')).toHaveLength(3)

    await button('Copy').trigger('click')
    await flushPromises()
    expect(share.copyText).toHaveBeenCalledExactlyOnceWith(text)
    expect(wrapper.find('.message').text()).toBe('Copied')
  })

  it('shares JSON once it is ready; the buttons wait for it', async () => {
    const { button } = open()
    await button('JSON').trigger('click')
    expect(button('Share').attributes('disabled')).toBeDefined()
    expect(button('Copy').attributes('disabled')).toBeDefined()
    await flushPromises()
    await button('Share').trigger('click')
    const [name, text, type] = share.shareFile.mock.calls[0]!
    expect(name).toMatch(/\.json$/)
    expect(type).toBe('application/json')
    expect(JSON.parse(text).runs).toHaveLength(2)
  })

  it('drops JSON that is ready only after going back to CSV', async () => {
    let finish = (_points: StoredPoint[]) => {}
    const { button } = open(() => new Promise((resolve) => (finish = resolve)))
    await button('JSON').trigger('click')
    await flushPromises()
    await button('CSV').trigger('click')
    finish([])
    await flushPromises()
    await button('Copy').trigger('click')
    expect(share.copyText.mock.calls[0]![0]).toMatch(/^id,start_time/)
  })

  it('stops reading runs when it is closed', async () => {
    let finish = (_points: StoredPoint[]) => {}
    const loadPoints = vi.fn<() => Promise<StoredPoint[]>>(
      () => new Promise((resolve) => (finish = resolve)),
    )
    const { wrapper, button } = open(loadPoints)
    await button('JSON').trigger('click')
    await flushPromises()
    wrapper.unmount()
    finish([])
    await flushPromises()
    expect(loadPoints).toHaveBeenCalledOnce()
  })

  it('says so when preparing, sharing or copying fails', async () => {
    const { wrapper, button } = open(async () => {
      throw new Error('db')
    })
    share.shareFile.mockRejectedValueOnce(new Error('disk full'))
    await button('Share').trigger('click')
    await flushPromises()
    expect(wrapper.find('.message').text()).toBe('Could not share the file.')
    share.copyText.mockRejectedValueOnce(new Error('not allowed'))
    await button('Copy').trigger('click')
    await flushPromises()
    expect(wrapper.find('.message').text()).toBe('Could not copy. Try Share.')
    await button('JSON').trigger('click')
    await flushPromises()
    expect(wrapper.find('.message').text()).toBe('Could not prepare the export.')
    expect(button('Share').attributes('disabled')).toBeDefined()
  })
})

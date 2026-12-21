import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useRunFilterStore } from '@/stores/runFilter'
import router from '../index'

describe('run filter and navigation (#248)', () => {
  beforeEach(async () => {
    setActivePinia(createPinia())
    await router.push({ name: 'history' })
    useRunFilterStore().toggleType('intervals')
  })

  it('keeps the filter on the heatmap, a run and the session opened from it', async () => {
    await router.push({ name: 'heatmap' })
    await router.push({ name: 'run-summary', params: { id: 'r1' } })
    await router.push({ name: 'session', params: { id: 'p1', sid: 's1' } })
    await router.push({ name: 'history' })
    expect(useRunFilterStore().filter.types).toEqual(['intervals'])
  })

  it.each(['run', 'trends', 'training', 'settings'])(
    'clears the filter on the %s tab',
    async (name) => {
      await router.push({ name })
      expect(useRunFilterStore().count).toBe(0)
    },
  )
})

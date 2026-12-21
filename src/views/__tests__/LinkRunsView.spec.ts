import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { routes } from '@/router'
import { createMemoryRunRepository } from '@/lib/db/memoryRunRepository'
import type { RunRepository, StoredPoint } from '@/lib/db/runRepository'
import type { SessionStep, SessionType } from '@/lib/training'
import { useRunStore } from '@/stores/run'
import { useTrainingStore } from '@/stores/training'

enableAutoUnmount(afterEach)

const DAY = 86_400_000
const START = new Date(2022, 2, 1, 18, 5).getTime()

/** Minutes of running (R) and walking (W), as points going north */
function points(text: string, from: number): StoredPoint[] {
  const out: StoredPoint[] = [{ lat: 53, lon: 6, timestamp: from, segment: 0 }]
  let metres = 0
  for (const [i, c] of [...text].entries()) {
    for (let s = 5; s <= 60; s += 5) {
      metres += (c === 'R' ? 2.7 : 1.4) * 5
      const timestamp = from + (i * 60 + s) * 1000
      out.push({ lat: 53 + metres / 111_195, lon: 6, timestamp, segment: 0 })
    }
  }
  return out
}

const step = (kind: SessionStep['kind'], minutes: number): SessionStep => ({
  id: crypto.randomUUID(),
  sessionId: '',
  position: 0,
  kind,
  targetKind: 'duration',
  targetValue: minutes * 60,
  paceMin: null,
  paceMax: null,
  repetitions: null,
  span: null,
})

let runRepo: RunRepository
let programId: string
/** Session ids: s1 = 3 × (run 1 / walk 2), s2 = 2 × (run 5 / walk 2), s3 without steps */
let s: string[]

beforeEach(async () => {
  setActivePinia(createPinia())
  document.body.innerHTML = ''
  runRepo = createMemoryRunRepository()
  useRunStore().useRepository(runRepo)
  const training = useTrainingStore()
  programId = await training.createProgram({
    name: 'Old plan',
    goal: null,
    weeks: 2,
    startDate: null,
  })
  const add = (week: number, title: string, type: SessionType = 'runwalk') =>
    training.saveSession(programId, { week, type, title, notes: null })
  s = [await add(1, 'Short'), await add(1, 'Five')]
  await add(1, 'Off', 'rest')
  s.push(await add(2, 'Open'))
  const repeated = (n: number, run: number, walk: number) =>
    Array.from({ length: n }, () => [step('run', run), step('walk', walk)]).flat()
  await training.replaceSteps(s[0]!, repeated(3, 1, 2))
  await training.replaceSteps(s[1]!, repeated(2, 5, 2))
})

/** A finished run `day` days after the first, linked to nothing unless told */
async function addRun(id: string, day: number, text: string, sessionId: string | null = null) {
  const startedAt = START + day * DAY
  const elapsedMs = text.length * 60_000
  await runRepo.importRun(
    {
      id,
      name: null,
      status: 'finished',
      startedAt,
      finishedAt: startedAt + elapsedMs,
      elapsedMs,
      segment: 0,
      segmentStartedAt: null,
      movingMs: elapsedMs,
      distanceM: 3000,
      sessionId,
      recordingLostAt: null,
    },
    points(text, startedAt),
  )
}

const SHORT = 'WWRWWRWWRWWWW'
const FIVE = 'WWRRRRRWWRRRRRWWWW'
/** Steady running */
const STEADY = 'RRRRRRRRRRRRRRRRRRRR'

async function open() {
  const router = createRouter({ history: createMemoryHistory(), routes })
  await router.push(`/training/${programId}/link`)
  const wrapper = mount(RouterView, { global: { plugins: [router] }, attachTo: document.body })
  await flushPromises()
  // The patterns are read in batches, with a timer in between
  await vi.waitFor(() => expect(wrapper.text()).not.toMatch(/Loading…|Reading the pattern…/))
  await flushPromises()
  return { wrapper, router }
}
type Wrapper = Awaited<ReturnType<typeof open>>['wrapper']

const row = (w: Wrapper, id: string) => w.get(`[data-run="${id}"]`)
const rowIds = (w: Wrapper) => w.findAll('[data-run]').map((r) => r.attributes('data-run'))
const picks = (w: Wrapper, id: string) =>
  row(w, id)
    .findAll('.pick')
    .map((b) =>
      b
        .findAll('span')
        .map((x) => x.text())
        .join(' | '),
    )
async function click(w: Wrapper, label: string | RegExp, within = 'button') {
  const found = w
    .findAll(within)
    .find((b) => (typeof label === 'string' ? b.text() === label : label.test(b.text())))
  if (!found) throw new Error(`No button ${label} in: ${w.text()}`)
  await found.trigger('click')
  await flushPromises()
}
const sessionOf = async (id: string) => (await runRepo.getRun(id))!.sessionId

describe('Link runs (#230)', () => {
  it('opens from the program, and not from one with rest days only', async () => {
    const training = useTrainingStore()
    const router = createRouter({ history: createMemoryHistory(), routes })
    await router.push(`/training/${programId}`)
    const wrapper = mount(RouterView, { global: { plugins: [router] } })
    await flushPromises()
    expect(wrapper.get('.link-runs').attributes('href')).toBe(`/training/${programId}/link`)

    const rest = await training.createProgram({ name: 'R', goal: null, weeks: 1, startDate: null })
    await training.saveSession(rest, { week: 1, type: 'rest', title: '', notes: null })
    await router.push(`/training`)
    await router.push(`/training/${rest}`)
    await flushPromises()
    expect(wrapper.find('.link-runs').exists()).toBe(false)
  })

  it('lists the runs without a session, oldest first, with their pattern', async () => {
    await addRun('late', 9, STEADY)
    await addRun('linked', 4, SHORT, s[0]!)
    await addRun('early', 0, STEADY)
    const { wrapper } = await open()
    expect(rowIds(wrapper)).toEqual(['early', 'late'])
    expect(wrapper.text()).toContain('2 runs without a session')
    expect(row(wrapper, 'early').text()).toContain('Tue 1 Mar 2022 · 18:05')
    expect(row(wrapper, 'early').text()).toContain('20:00 · 3.00 km')
    expect(row(wrapper, 'early').get('[role="img"]').attributes('aria-label')).toBe('run 20 min')
  })

  it('fills nothing in, and links exactly the chosen runs', async () => {
    await addRun('1', 0, SHORT)
    await addRun('2', 2, STEADY)
    await addRun('3', 4, FIVE)
    await addRun('4', 6, SHORT)
    const { wrapper } = await open()
    expect(picks(wrapper, '1')).toEqual(['Next in order | W1 S1 | Short', ''])
    expect(wrapper.get('.footer__btn').text()).toBe('Choose a session to link')

    await row(wrapper, '1').get('.pick').trigger('click')
    expect(picks(wrapper, '1')).toEqual(['✓ W1 S1 | Short'])
    await row(wrapper, '3').get('.pick').trigger('click')
    expect(picks(wrapper, '3')).toEqual(['✓ W1 S2 | Five'])
    // After W1 S2 comes W2 S1, past the rest day
    expect(picks(wrapper, '4')[0]).toBe('Next in order | W2 S1 | Open')

    await click(wrapper, 'Link 2 runs')
    expect(wrapper.get('[role="status"].notice').text()).toBe('Linked 2 runs')
    expect(rowIds(wrapper)).toEqual(['2', '4'])
    expect([await sessionOf('1'), await sessionOf('2'), await sessionOf('3')]).toEqual([
      s[0],
      null,
      s[1],
    ])
    expect(picks(wrapper, '2')[0]).toBe('Next in order | W1 S2 | Five')
  })

  it('moves "next in order" along with a choice, and lets a session be chosen twice', async () => {
    await addRun('1', 0, STEADY)
    await addRun('2', 2, STEADY)
    const { wrapper } = await open()
    expect(picks(wrapper, '2')[0]).toBe('Next in order | W1 S1 | Short')
    await row(wrapper, '1').get('.pick').trigger('click')
    expect(picks(wrapper, '1')).toEqual(['✓ W1 S1 | Short'])
    expect(picks(wrapper, '2')[0]).toMatch(/W1 S2/)

    // The same session again, from the full list
    await row(wrapper, '2').get('.pick--other').trigger('click')
    await flushPromises()
    await click(wrapper, /Short/, '.choice:not(.suggestion)')
    expect(picks(wrapper, '2')[0]).toMatch(/✓ W1 S1/)
    await click(wrapper, 'Link 2 runs')
    expect([await sessionOf('1'), await sessionOf('2')]).toEqual([s[0], s[0]])
    expect(wrapper.text()).toContain('Every run has a session.')
  })

  it('clears a choice from the picker, which shows the next in order and every place', async () => {
    await addRun('1', 0, SHORT)
    const { wrapper } = await open()
    await row(wrapper, '1').get('.pick').trigger('click')
    await row(wrapper, '1').get('.pick--chosen').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="dialog"] h2').text()).toBe('Session for Tue 1 Mar 2022')
    expect(wrapper.findAll('.suggestion .choice__mark').map((m) => m.text())).toEqual(['Next'])
    // The run's bar and the planned bar of the next session
    expect(wrapper.findAll('.this-run [role="img"], .suggestion [role="img"]')).toHaveLength(2)
    const places = wrapper.findAll('.choice:not(.suggestion) .choice__week').map((w) => w.text())
    expect(places).toEqual(['W1 S1', 'W1 S2', 'W2 S1'])
    await click(wrapper, "Don't link this run")
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    expect(row(wrapper, '1').find('.pick--chosen').exists()).toBe(false)
    const btn = wrapper.get('.footer__btn')
    expect(btn.text()).toBe('Choose a session to link')
    expect(btn.attributes('disabled')).toBeDefined()
  })

  it('offers the order and the full list for a run without a pattern', async () => {
    await addRun('1', 0, 'RR')
    const { wrapper } = await open()
    expect(row(wrapper, '1').text()).toContain('No run/walk pattern')
    expect(picks(wrapper, '1')).toEqual(['Next in order | W1 S1 | Short', ''])
  })

  it('links only the runs of the chosen period', async () => {
    await addRun('mar', 0, SHORT)
    await addRun('jun', 100, SHORT)
    const { wrapper } = await open()
    await row(wrapper, 'mar').get('.pick').trigger('click')
    await row(wrapper, 'jun').get('.pick').trigger('click')
    expect(wrapper.get('.footer__btn').text()).toBe('Link 2 runs')
    await wrapper.get('[aria-label="Period start"]').setValue(2022 * 12 + 4)
    expect(rowIds(wrapper)).toEqual(['jun'])
    await click(wrapper, 'Link 1 run')
    expect([await sessionOf('mar'), await sessionOf('jun')]).toEqual([null, s[1]])
    expect(rowIds(wrapper)).toEqual(['mar'])
  })

  it('keeps the runs that could not be linked, with their choice', async () => {
    await addRun('1', 0, SHORT)
    await addRun('2', 2, FIVE)
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const store = runRepo.setRunSession
    runRepo.setRunSession = async (runId, sessionId) => {
      if (runId === '1') throw new Error('disk full')
      return store(runId, sessionId)
    }
    const { wrapper } = await open()
    await row(wrapper, '1').get('.pick').trigger('click')
    await row(wrapper, '2').get('.pick').trigger('click')
    await click(wrapper, 'Link 2 runs')
    expect(wrapper.get('[role="alert"]').text()).toBe(
      'Linked 1 of 2 runs. The others are still here; try again.',
    )
    expect(rowIds(wrapper)).toEqual(['1'])
    expect(wrapper.get('.footer__btn').text()).toBe('Link 1 run')
  })

  it('asks before leaving with choices of your own, also from another tab', async () => {
    await addRun('1', 0, STEADY)
    const { wrapper, router } = await open()
    await row(wrapper, '1').get('.pick').trigger('click')
    await click(wrapper, '‹ Back')
    expect(wrapper.get('[role="alertdialog"]').text()).toContain('Your 1 choice is lost.')
    await click(wrapper, 'Stay')
    await router.push('/history')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('link-runs')
    await click(wrapper, 'Leave')
    expect(router.currentRoute.value.name).toBe('history')
    expect(await sessionOf('1')).toBeNull()
  })

  it('leaves without asking when nothing was chosen', async () => {
    await addRun('1', 0, SHORT)
    const { wrapper, router } = await open()
    await click(wrapper, '‹ Back')
    expect(router.currentRoute.value.name).toBe('program')
  })

  it('says so when the program is gone or the runs cannot be read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const list = runRepo.listFinished
    runRepo.listFinished = () => Promise.reject(new Error('no db'))
    const { wrapper } = await open()
    expect(wrapper.text()).toContain('Could not load the runs')
    runRepo.listFinished = list
    await click(wrapper, 'Retry')
    expect(wrapper.text()).toContain('Every run has a session.')
    programId = 'gone'
    expect((await open()).wrapper.text()).toContain('This program no longer exists')
  })
})

describe('test runs on the Link runs screen (#249)', () => {
  it('does not offer them, and a linked one does not take its session', async () => {
    await addRun('linkedTest', 0, SHORT, s[0]!)
    await addRun('looseTest', 1, SHORT)
    await addRun('real', 2, SHORT)
    await runRepo.setTestRun('linkedTest', true)
    await runRepo.setTestRun('looseTest', true)
    const { wrapper } = await open()
    expect(rowIds(wrapper)).toEqual(['real'])
    expect(row(wrapper, 'real').text()).toContain('Short')
  })
})

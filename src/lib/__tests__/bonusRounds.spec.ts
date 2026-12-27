import { describe, expect, it } from 'vitest'
import type { SessionStep } from '../training'
import { initStepCueState, nextStepCue } from '../stepCues'
import {
  advanceSteps,
  applyChange,
  bonusPhase,
  expandSteps,
  nextStepLabel,
  startBonusRound,
  stepKindLabel,
  stepProgress,
  withBonusRounds,
  type RunStep,
  type TimelineStep,
} from '../stepProgress'

let ids = 0
const step = (kind: SessionStep['kind'], over: Partial<SessionStep> = {}): SessionStep => ({
  id: `s${ids++}`,
  sessionId: 'session',
  position: 0,
  kind,
  targetKind: 'none',
  targetValue: null,
  paceMin: null,
  paceMax: null,
  repetitions: null,
  span: null,
  ...over,
})
const timed = (kind: SessionStep['kind'], seconds: number) =>
  step(kind, { targetKind: 'duration', targetValue: seconds })
const repeat = (repetitions: number) => step('repeat', { repetitions, span: 2 })
const rounds = (n: number) => [repeat(n), timed('run', 60), timed('walk', 40)]

// 2 rounds of 100 s, then a cool-down of 200 s: the scheduled rounds end at 3:20, the session at 6:40
const withCooldown = expandSteps([...rounds(2), timed('cooldown', 200)])
const withoutCooldown = expandSteps(rounds(2))

/** A run of this session, driven as `useSessionSteps` and `useStepCues` do, a tick every 5 s */
function follow(scheduled: TimelineStep[]) {
  let runSteps: RunStep[] = []
  let asked = 0
  let seconds = 0
  let cues: ReturnType<typeof initStepCueState> | null = null
  const said: string[] = []
  const totals = () => ({ elapsedMs: seconds * 1000, distanceM: seconds * 2 })
  const timeline = () => withBonusRounds(scheduled, runSteps, asked)
  function tick() {
    const change = advanceSteps(timeline(), runSteps, totals())
    if (change) runSteps = applyChange(runSteps, change)
    cues ??= initStepCueState(timeline(), runSteps, totals())
    const cue = nextStepCue(cues, timeline(), runSteps, totals())
    if (!cue) return
    cues = cue.state
    said.push(cue.text)
  }
  tick()
  return {
    until(to: number) {
      while (seconds < to) {
        seconds = Math.min(seconds + 5, to)
        tick()
      }
      return this
    },
    ask(n: number) {
      asked = n
      return this
    },
    start(n = 1) {
      const started = Math.max(0, ...runSteps.map((s) => s.bonus ?? 0))
      const change = startBonusRound(scheduled, runSteps, totals())
      if (!change) return false
      runSteps = applyChange(runSteps, change)
      asked = started + n
      tick()
      return true
    },
    /** "run", "bonus 1 walk", ... of every step, run or still to do */
    plan: () => timeline().map((s) => (s.bonus ? `bonus ${s.bonus} ${s.kind}` : s.kind)),
    phase: () => bonusPhase(scheduled, runSteps, asked),
    current: () => stepProgress(timeline(), runSteps, totals())!,
    steps: () => runSteps,
    /** What was said since the last look, without "Walk in 10 seconds" */
    said: () => said.splice(0).filter((t) => !t.includes(' in ')),
  }
}

describe('bonus rounds (#285)', () => {
  it('leaves a session without bonus rounds as it is', () => {
    expect(withBonusRounds(withCooldown, [], 0)).toBe(withCooldown)
  })

  it('puts rounds asked for in advance after the scheduled ones, before the cool-down', () => {
    const run = follow(withCooldown).until(30).ask(2)
    const bonus = [1, 2].flatMap((n) => [`bonus ${n} run`, `bonus ${n} walk`])
    expect(run.plan()).toEqual(['run', 'walk', 'run', 'walk', ...bonus, 'cooldown'])
    expect(run.current().count).toBe(9)
    run.until(210)
    expect(stepKindLabel(run.current().current!)).toBe('Run · bonus 1')
    expect(nextStepLabel(run.current().next!)).toBe('Walk 0:40 · bonus 1')
    run.until(810)
    expect(run.current().done).toBe(true)
    expect(run.steps().map((s) => s.position)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8])
  })

  it('takes back rounds that have not started, never the round under way or a scheduled one', () => {
    const run = follow(withCooldown).until(30).ask(2)
    run.ask(0)
    expect(run.plan()).toEqual(withCooldown.map((s) => s.kind))
    run.ask(2).until(210).ask(0) // in bonus round 1
    expect(run.plan().slice(4)).toEqual(['bonus 1 run', 'bonus 1 walk', 'cooldown'])
  })

  it('stops the cool-down for a bonus round, and does it in full afterwards', () => {
    const run = follow(withCooldown).until(240)
    expect(run.phase()).toBe('start')
    expect(run.start()).toBe(true)
    expect(run.phase()).toBe('add')
    expect(run.steps()[4]).toMatchObject({ kind: 'cooldown', endedElapsedMs: 240_000 })
    expect(run.steps()[5]).toMatchObject({ kind: 'run', bonus: 1, startedElapsedMs: 240_000 })
    run.until(345)
    expect(run.current()).toMatchObject({ current: { kind: 'cooldown' }, leftMs: 195_000 })
    // And once more
    expect(run.start(2)).toBe(true)
    run.until(345 + 205)
    expect(run.current().current).toMatchObject({ kind: 'cooldown' })
    expect(run.plan().slice(4)).toEqual([
      'cooldown',
      'bonus 1 run',
      'bonus 1 walk',
      'cooldown',
      'bonus 2 run',
      'bonus 2 walk',
      'bonus 3 run',
      'bonus 3 walk',
      'cooldown',
    ])
  })

  it('starts a bonus round from a done session, with or without a cool-down', () => {
    for (const [scheduled, end] of [
      [withCooldown, 400],
      [withoutCooldown, 200],
    ] as const) {
      const run = follow(scheduled).until(end + 60)
      expect(run.current().done).toBe(true)
      expect(run.phase()).toBe('start')
      expect(run.start()).toBe(true)
      // It starts at the tap, not where the session ended
      expect(run.steps()[scheduled.length]).toMatchObject({
        bonus: 1,
        startedElapsedMs: (end + 60) * 1000,
      })
    }
  })

  it('starts nothing by hand while rounds are still being run', () => {
    const run = follow(withCooldown).until(150)
    expect(run.phase()).toBe('add')
    expect(run.start()).toBe(false)
  })

  it('is not offered for a session without a repeat', () => {
    const plain = follow(expandSteps([timed('run', 60), timed('cooldown', 60)])).until(70)
    expect(plain.phase()).toBeNull()
    expect(plain.ask(2).plan()).toEqual(['run', 'cooldown'])
  })

  it('repeats the last repeat, after the steps that follow it', () => {
    const scheduled = expandSteps([
      repeat(2),
      timed('run', 30),
      timed('walk', 30),
      repeat(2),
      timed('run', 90),
      timed('recovery', 60),
      timed('walk', 120),
      timed('cooldown', 200),
    ])
    const plan = withBonusRounds(scheduled, [], 1)
    expect(plan.slice(-4).map((s) => [s.kind, s.targetValue, s.bonus])).toEqual([
      ['walk', 120, undefined],
      ['run', 90, 1],
      ['recovery', 60, 1],
      ['cooldown', 200, undefined],
    ])
  })

  describe('cues', () => {
    const LAST = 'Last one. Bonus round. Run, 1 minute'

    it('says "Last one" at the last round to be run, not at the scheduled one', () => {
      const run = follow(withCooldown).until(30).ask(2).until(700)
      expect(run.said()).toEqual([
        'Run, 1 minute',
        'Walk, 40 seconds',
        'Run, 1 minute',
        'Walk, 40 seconds',
        'Bonus round. Run, 1 minute',
        'Walk, 40 seconds',
        LAST,
        'Walk, 40 seconds',
        'Cool-down, 3 minutes 20 seconds',
        'Session done',
      ])
    })

    it('says it again when a round is added during the last one or the cool-down', () => {
      const run = follow(withCooldown).until(120)
      expect(run.said()).toContain('Last one. Run, 1 minute')
      run.ask(1).until(240)
      expect(run.said()).toContain(LAST)
      run.until(320)
      run.start()
      expect(run.said().pop()).toBe(LAST)
    })

    it('says "Session done" again after a bonus round', () => {
      const run = follow(withoutCooldown).until(210)
      expect(run.said().pop()).toBe('Session done')
      run.start()
      run.until(320)
      expect(run.said()).toEqual([LAST, 'Walk, 40 seconds', 'Session done'])
    })

    it('keeps "Last one" of an earlier repeat', () => {
      const two = expandSteps([...rounds(2), ...rounds(2)])
      const run = follow(two).ask(1).until(410)
      expect(run.said().filter((t) => t.startsWith('Last one'))).toEqual([
        'Last one. Run, 1 minute',
        LAST,
      ])
    })

    it('counts only the scheduled rounds for the halfway cue (#284)', () => {
      const run = follow(expandSteps(rounds(4)))
        .ask(4)
        .until(790)
      expect(run.said().filter((t) => t.startsWith('Halfway'))).toEqual([
        'Halfway. Round 3 of 4. Run, 1 minute',
      ])
    })
  })
})

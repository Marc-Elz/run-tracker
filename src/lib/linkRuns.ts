/**
 * What the "Link runs" screen suggests (#230): for every run without a session, the next session
 * in date order and the session whose run/walk pattern fits best. Pure; the user decides.
 */
import { fitLabel, GOOD_FIT, shapeFit, type FitLabel, type Shape } from './runShape'

/** A session that can be run, in program order */
export interface LinkSession {
  id: string
  /** Null when its steps don't say when to run and walk */
  shape: Shape | null
}

/** How well every session with a shape fits a run, by session id; lower is better */
export type Fits = ReadonlyMap<string, number>

const isWalk = (shape: Shape) => !shape.includes(true)

/**
 * The fit of a run with every session. Sessions that are one long walk all get the best of their
 * fits: the recording also holds the warm-up and the walk home, so its length can't tell them
 * apart and the order has to.
 */
export function fitSessions(run: Shape, sessions: readonly LinkSession[]): Fits {
  const fits = new Map<string, number>()
  const walks: string[] = []
  for (const { id, shape } of sessions) {
    if (!shape) continue
    fits.set(id, shapeFit(shape, run))
    if (isWalk(shape)) walks.push(id)
  }
  const best = Math.min(...walks.map((id) => fits.get(id)!))
  for (const id of walks) fits.set(id, best)
  return fits
}

/** Sessions by fit, best first. Equal fits: the next in order, then one without a run, then program order */
function ranked(
  fits: Fits,
  sessions: readonly LinkSession[],
  nextId: string | null,
  taken: ReadonlySet<string>,
): string[] {
  const rank = (id: string) => (id === nextId ? 0 : taken.has(id) ? 2 : 1)
  return sessions
    .filter((s) => fits.has(s.id))
    .sort((a, b) => fits.get(a.id)! - fits.get(b.id)! || rank(a.id) - rank(b.id))
    .map((s) => s.id)
}

export interface LinkRun {
  id: string
  /** The session it has in storage; null for a run that can be linked here */
  sessionId: string | null
}

export interface LinkRow {
  runId: string
  /** The session chosen for it, null while there is none */
  chosen: string | null
  /** The session after that of the nearest earlier run; null past the last one */
  next: string | null
  /** The best fitting sessions, best first */
  best: string[]
}

/**
 * The rows of the runs without a session. `runs` are all finished runs, oldest first: "next in
 * order" follows on from the nearest earlier run of this program, chosen here or linked before.
 * Before any of those it is the first session without a run.
 */
export function linkRows(
  runs: readonly LinkRun[],
  sessions: readonly LinkSession[],
  choices: ReadonlyMap<string, string>,
  fits: ReadonlyMap<string, Fits | null>,
): LinkRow[] {
  const index = new Map(sessions.map((s, i) => [s.id, i]))
  const taken = new Set<string>(choices.values())
  for (const r of runs) if (r.sessionId !== null) taken.add(r.sessionId)
  let next = sessions.find((s) => !taken.has(s.id))?.id ?? null
  const rows: LinkRow[] = []
  for (const r of runs) {
    const chosen = r.sessionId ?? choices.get(r.id) ?? null
    if (r.sessionId === null) {
      const own = fits.get(r.id)
      const best = own ? ranked(own, sessions, next, taken) : []
      rows.push({ runId: r.id, chosen, next, best })
    }
    const at = chosen === null ? undefined : index.get(chosen)
    if (at !== undefined) next = sessions[at + 1]?.id ?? null
  }
  return rows
}

/**
 * The session to fill in beforehand: the best one, only when it fits well. Never a walk: the
 * pattern can't tell one walk session from another, or from any other walk.
 */
export function goodFit(
  row: LinkRow,
  fits: Fits | null | undefined,
  sessions: readonly LinkSession[],
): string | null {
  const best = row.best[0]
  if (best === undefined || !fits || fits.get(best)! > GOOD_FIT) return null
  const shape = sessions.find((s) => s.id === best)?.shape
  return shape && !isWalk(shape) ? best : null
}

export interface Suggestion {
  sessionId: string
  /** It is the next session in date order */
  next: boolean
  /** How its pattern fits; null when that can't be told */
  fit: FitLabel | null
}

/** The next in order first, then the best fits, each session once; `patterns` is how many of those */
export function suggestions(
  row: LinkRow,
  fits: Fits | null | undefined,
  patterns: number,
): Suggestion[] {
  const label = (id: string) => {
    const fit = fits?.get(id)
    return fit === undefined ? null : fitLabel(fit)
  }
  const best = row.best.slice(0, patterns)
  const ids = row.next === null ? best : [row.next, ...best.filter((id) => id !== row.next)]
  return ids.map((id) => ({ sessionId: id, next: id === row.next, fit: label(id) }))
}

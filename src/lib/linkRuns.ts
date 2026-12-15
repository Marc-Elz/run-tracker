/**
 * What the "Link runs" screen suggests (#230): for every run without a session, the next session
 * in date order. Pure; the user decides, and any session can be picked instead.
 */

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
}

/**
 * The rows of the runs without a session. `runs` are all finished runs, oldest first, and
 * `sessions` the ids of the program's sessions in program order: "next in order" follows on from
 * the nearest earlier run of this program, chosen here or linked before. Before any of those it
 * is the first session without a run.
 */
export function linkRows(
  runs: readonly LinkRun[],
  sessions: readonly string[],
  choices: ReadonlyMap<string, string>,
): LinkRow[] {
  const index = new Map(sessions.map((id, i) => [id, i]))
  const taken = new Set<string>(choices.values())
  for (const r of runs) if (r.sessionId !== null) taken.add(r.sessionId)
  let next = sessions.find((id) => !taken.has(id)) ?? null
  const rows: LinkRow[] = []
  for (const r of runs) {
    const chosen = r.sessionId ?? choices.get(r.id) ?? null
    if (r.sessionId === null) rows.push({ runId: r.id, chosen, next })
    const at = chosen === null ? undefined : index.get(chosen)
    if (at !== undefined) next = sessions[at + 1] ?? null
  }
  return rows
}

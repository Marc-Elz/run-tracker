import { formatDistanceKm, formatRunDate, runTitle } from '@/lib/format'

/**
 * What went wrong with an item, which decides the advice:
 * - details: the run, or the program's own fields, can't be read
 * - session: a session of the program or its steps can't be read
 * - session-id: a session of the program has no id
 * - ids: the program shares ids with another one, in the file or on this phone
 * - link: only the run's session link is unusable; the run itself is kept (#277)
 */
export type ProblemCause = 'details' | 'session' | 'session-id' | 'ids' | 'link'

/** A run or program in a backup file that can't be read back as it was (#281) */
export interface BackupProblem {
  kind: 'run' | 'program'
  /** What can still be read of it, else its place in the file: "Run 12 in the file" */
  label: string
  /** Why, in words for the user */
  reason: string
  cause: ProblemCause
  /** Left out of a restore, but this phone already has it, so nothing is missing */
  onPhone?: boolean
}

export type BackupResult =
  | {
      action: 'backup'
      runs: number
      programs: number
      savedAs: string | null
      problems: BackupProblem[]
    }
  | {
      action: 'restore'
      added: number
      skipped: number
      programsAdded: number
      programsSkipped: number
      problems: BackupProblem[]
    }

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null
const isShown = (v: unknown): v is string => typeof v === 'string' && v.trim() !== ''
const MAX_LABEL = 60
const short = (s: string) =>
  s.trim().length > MAX_LABEL ? `${s.trim().slice(0, MAX_LABEL)}…` : s.trim()

/** "Haren · Wed 28 Oct · 5.02 km" from whatever can be read; `index` is its place in the file */
export function runLabel(raw: unknown, index: number): string {
  const { name, startedAt, distanceM } = isObject(raw) ? raw : {}
  const hasDate = typeof startedAt === 'number' && !Number.isNaN(new Date(startedAt).getTime())
  const title = isShown(name)
    ? short(name) + (hasDate ? ` · ${formatRunDate(startedAt)}` : '')
    : hasDate
      ? runTitle({ name: null, startedAt })
      : `Run ${index + 1} in the file`
  const hasDistance = typeof distanceM === 'number' && Number.isFinite(distanceM) && distanceM >= 0
  return hasDistance ? `${title} · ${formatDistanceKm(distanceM)} km` : title
}

export function programLabel(raw: unknown, index: number): string {
  const name = isObject(raw) ? raw.name : undefined
  return isShown(name) ? short(name) : `Program ${index + 1} in the file`
}

/** 'Session "Easy run" in week 2', for the reason a program can't be read */
export function sessionLabel(raw: unknown): string {
  const { title, week } = isObject(raw) ? raw : {}
  const named = isShown(title) ? `Session "${short(title)}"` : 'A session without a title'
  return typeof week === 'number' && Number.isFinite(week) ? `${named} in week ${week}` : named
}

/** "3 runs, 2 programs"; runs and programs are never added together */
export function countsText(runs: number, programs: number, none = 'nothing'): string {
  const parts: string[] = []
  if (runs > 0) parts.push(runs === 1 ? '1 run' : `${runs} runs`)
  if (programs > 0) parts.push(programs === 1 ? '1 program' : `${programs} programs`)
  return parts.length > 0 ? parts.join(', ') : none
}

const count = (problems: BackupProblem[], kind: BackupProblem['kind']) =>
  problems.filter((p) => p.kind === kind).length

/** The counts of a backup or restore, one line each */
export function resultLines(result: BackupResult): string[] {
  const lines: string[] = []
  const unlinked = result.problems.filter((p) => p.cause === 'link')
  // One that is on the phone anyway counts as that, not as left out
  const unreadable = result.problems.filter((p) => p.cause !== 'link' && !p.onPhone)
  const bad = countsText(count(unreadable, 'run'), count(unreadable, 'program'))
  if (result.action === 'backup') {
    const items = countsText(result.runs, result.programs)
    lines.push(
      result.savedAs === null
        ? `Backed up ${items}`
        : `Saved ${items} to Download/${result.savedAs}`,
    )
    if (unreadable.length > 0) lines.push(`In the file, but can't be restored from it: ${bad}`)
    if (unlinked.length > 0) {
      lines.push(`Would be restored without their session: ${countsText(unlinked.length, 0)}`)
    }
    return lines
  }
  lines.push(`Restored: ${countsText(result.added, result.programsAdded)}`)
  if (result.skipped + result.programsSkipped > 0) {
    lines.push(`Already on this phone: ${countsText(result.skipped, result.programsSkipped)}`)
  }
  if (unreadable.length > 0) lines.push(`Left out: ${bad}`)
  if (unlinked.length > 0) {
    lines.push(`Restored without their session: ${countsText(unlinked.length, 0)}`)
  }
  return lines
}

/** What the user can do: after a backup the data is still on the phone, after a restore maybe not */
export function problemAdvice(
  { kind, cause, onPhone }: BackupProblem,
  action: BackupResult['action'],
): string {
  if (cause === 'link') {
    return action === 'backup'
      ? 'Open the run and link it to its session again, then back up again. If its program is listed here too, fix that first.'
      : 'Open the run and link it to its session again.'
  }
  if (action === 'restore') {
    if (onPhone) {
      return `Nothing is missing: this ${kind} is already on this phone. Only its copy in this backup is damaged, so make a new backup.`
    }
    if (kind === 'run') {
      return 'Try another backup, or import the run from a GPX file.'
    }
    return cause === 'ids'
      ? 'The other program was kept. If you miss this one, make it again and link its runs with "Link runs".'
      : 'Try another backup, or make the program again and link its runs with "Link runs".'
  }
  if (kind === 'run') return 'To keep its route elsewhere, open the run and tap "Export GPX".'
  switch (cause) {
    case 'session':
      return 'Open the program, correct or delete that session, then back up again.'
    case 'session-id':
    case 'ids':
      return 'Open the program and tap "Duplicate program": the copy can be backed up. Then delete the original, link its runs to the copy with "Link runs", and back up again.'
    default:
      return 'Open the program, tap "Edit" and correct its details, then back up again.'
  }
}

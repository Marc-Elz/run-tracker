/**
 * What the pace and longest run graphs of Trends need from one run (#266): its running without the
 * walking, and the longest stretch run without a break. Read from the GPS speed for every run, so
 * session runs, free runs and imported runs compare fairly.
 */
import type { RunRecord, RunRepository } from '@/lib/db/runRepository'
import type { TrackPoint } from '@/lib/geo'
import { fillRunCache, type FillOptions } from '@/lib/runCache'
import { CELL_S, runCells } from '@/lib/runShape'
import { toSegments } from '@/lib/runSummary'

/** Bump when the rules below or those of `runShape.ts` change: stored results are then made again */
export const EFFORT_ALGO = 1

export interface RunEffort {
  runId: string
  algo: number
  /** Time and distance while running; 0 for a walk, or a recording too short to tell */
  runningMs: number
  runningM: number
  longestMs: number
}

/**
 * The running of a run. One slow cell between two running ones doesn't end the longest stretch:
 * it is as often a GPS dip as a walk. Two in a row do, and so does every pause.
 */
export function runEffort(
  segments: readonly TrackPoint[][],
): Pick<RunEffort, 'runningMs' | 'runningM' | 'longestMs'> {
  const found = runCells(segments)
  if (found === null) return { runningMs: 0, runningM: 0, longestMs: 0 }
  const { cells, pausesAt } = found

  let seconds = 0
  let metres = 0
  let longest = 0
  /** Where the current stretch began, null while walking */
  let start: number | null = null
  cells.forEach((cell, i) => {
    const from = i * CELL_S
    const to = from + cell.seconds
    if (cell.run) {
      seconds += cell.seconds
      metres += cell.metres
    }
    if (!cell.run && !(cells[i - 1]?.run && cells[i + 1]?.run)) {
      start = null
      return
    }
    let stretchStart = start ?? from
    for (const pause of pausesAt) {
      if (pause <= from || pause > to) continue
      longest = Math.max(longest, pause - stretchStart)
      stretchStart = pause
    }
    longest = Math.max(longest, to - stretchStart)
    start = stretchStart
  })
  return {
    runningMs: Math.round(seconds * 1000),
    runningM: metres,
    longestMs: Math.round(longest * 1000),
  }
}

/** The efforts of `runs` by run id, made from the points and saved where they are missing */
export async function loadRunEfforts(
  repo: Pick<RunRepository, 'loadPoints' | 'readEfforts' | 'saveEffort'>,
  runs: readonly RunRecord[],
  options?: FillOptions,
): Promise<{ efforts: Map<string, RunEffort>; failed: number }> {
  const { byRun, failed } = await fillRunCache(
    {
      runs,
      stored: await repo.readEfforts(),
      algo: EFFORT_ALGO,
      build: async (run) => ({
        runId: run.id,
        algo: EFFORT_ALGO,
        ...runEffort(toSegments(await repo.loadPoints(run.id), run.segment)),
      }),
      save: (effort) => repo.saveEffort(effort),
    },
    options,
  )
  return { efforts: byRun, failed }
}

/**
 * Results worked out from a run's GPS points and stored, so they are made only once: the routes of
 * the heatmap (#21) and the running of a run for Trends (#266).
 */
import type { RunRecord } from '@/lib/db/runRepository'

/** Runs built per step; progress is reported between steps so the screen can update */
const BATCH = 10

interface CachedResult {
  runId: string
  /** The version of the rules it was made with */
  algo: number
}

export interface FillOptions {
  /** Gets (done, total) of the runs that needed building */
  onProgress?: (done: number, total: number) => void
  /** Asked before every run: true ends the work early, as when the screen is left */
  stopped?: () => boolean
}

/**
 * The result of every run in `runs`: the stored one, or a new one where it is missing or made with
 * other rules. New ones are saved. A run that fails is counted, left out and tried again next time.
 */
export async function fillRunCache<T extends CachedResult>(
  cache: {
    runs: readonly RunRecord[]
    stored: readonly T[]
    algo: number
    build: (run: RunRecord) => Promise<T>
    save: (result: T) => Promise<void>
  },
  { onProgress, stopped }: FillOptions = {},
): Promise<{ byRun: Map<string, T>; failed: number }> {
  const byRun = new Map(cache.stored.filter((r) => r.algo === cache.algo).map((r) => [r.runId, r]))
  const todo = cache.runs.filter((r) => !byRun.has(r.id))
  let failed = 0
  for (let i = 0; i < todo.length; i++) {
    if (stopped?.()) break
    const run = todo[i]!
    try {
      const result = await cache.build(run)
      await cache.save(result)
      byRun.set(run.id, result)
    } catch (err) {
      console.warn('[db] could not work out run', run.id, err)
      failed++
    }
    if ((i + 1) % BATCH === 0 || i + 1 === todo.length) {
      onProgress?.(i + 1, todo.length)
      // Let the screen paint between batches
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
  }
  return { byRun, failed }
}

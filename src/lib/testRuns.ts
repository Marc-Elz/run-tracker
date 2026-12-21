/**
 * Test runs (#249): runs made to try something, not as training. One rule for the whole app: a
 * test run never counts as training data, so it is left out unless the user asks to see it. Pure.
 */

/** What the run filter does with test runs; `hide` is the default */
export type TestRunMode = 'hide' | 'include' | 'only'

/** The runs that count as training */
export const realRuns = <T extends { test?: true }>(runs: readonly T[]): T[] =>
  runs.filter((r) => !r.test)

/** The run ids the mode keeps, in their given order */
export const keepByTestMode = (
  runIds: readonly string[],
  testIds: ReadonlySet<string>,
  mode: TestRunMode,
): string[] => runIds.filter((id) => mode === 'include' || testIds.has(id) === (mode === 'only'))

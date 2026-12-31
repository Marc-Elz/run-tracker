import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { BackupError } from '@/lib/backup'
import type { BackupResult } from '@/lib/backupResult'
import {
  backUpRuns,
  restoreRuns,
  type BackupDestination,
  type BackupSource,
  type BackupTarget,
  type PreparedBackup,
} from '@/lib/backupRuns'
import { canSaveToDownloads } from '@/lib/saveToDownloads'
import type { RunRecord, StoredPoint } from '@/lib/db/runRepository'
import { collectGpx, importGpx, importResultText, type PickedFile } from '@/lib/importGpx'
import { useRunStore } from '@/stores/run'
import { useTrainingStore } from '@/stores/training'

/**
 * Backup and restore of all runs and training programs. Lives in a store, not in the Settings screen: the work goes on
 * when the user switches tab, and a second start must be refused while one is running (two
 * backups would write the same cache file).
 */
export const useBackupStore = defineStore('backup', () => {
  const run = useRunStore()
  const training = useTrainingStore()
  // Runs from the run store, programs from the training store, as one source and target
  const store: BackupSource & BackupTarget = {
    listFinished: () => run.listFinished(),
    loadPoints: (runId) => run.loadPoints(runId),
    loadRunSteps: (runId) => run.loadRunSteps(runId),
    loadPauses: (runId) => run.loadPauses(runId),
    importRun: (r, points, steps, pauses) => run.importRun(r, points, steps, pauses),
    listPrograms: () => training.listPrograms(),
    exportPrograms: () => training.exportPrograms(),
    importProgram: (bundle) => training.importProgram(bundle),
    getRun: (id) => run.getRun(id),
    getProgram: (id) => training.getProgram(id),
  }
  const busy = ref(false)
  // Progress, errors and the import result; a finished backup or restore is in `result`
  const message = ref('')
  // Stays, also across tabs, until closed or until the next backup, restore or import (#281)
  const result = ref<BackupResult | null>(null)
  // null until counted, or when the database cannot be read
  const finishedCount = ref<number | null>(null)
  const programCount = ref<number | null>(null)
  const nothingToBackUp = computed(() => finishedCount.value === 0 && programCount.value === 0)
  // The last backup file written; used again, not rebuilt, while the runs are unchanged
  let prepared: PreparedBackup | null = null
  // "Save to Downloads" needs Android 10+ on the phone (#220); shown until checked
  const downloadsAvailable = ref(true)

  // A long restore would hold up the writes of a run in progress
  const runActive = computed(() => run.status === 'running' || run.status === 'paused')
  const blocked = computed(() => busy.value || runActive.value)

  async function countItems() {
    try {
      finishedCount.value = (await run.listFinished()).length
    } catch {
      finishedCount.value = null
    }
    try {
      programCount.value = (await training.listPrograms()).length
    } catch {
      programCount.value = null
    }
  }

  async function checkDownloads() {
    downloadsAvailable.value = await canSaveToDownloads()
  }

  function clearResult() {
    result.value = null
  }

  async function backUp(destination: BackupDestination = 'share') {
    if (blocked.value) return
    busy.value = true
    message.value = ''
    clearResult()
    try {
      const outcome = await backUpRuns(
        store,
        Date.now(),
        (done, total) => {
          message.value = `Backing up ${done} of ${total} runs…`
        },
        prepared,
        destination,
      )
      prepared = outcome.prepared
      const { runs, programs, savedAs, problems } = outcome
      const empty = runs === 0 && programs === 0
      message.value = empty ? 'Nothing to back up' : ''
      if (!empty) result.value = { action: 'backup', runs, programs, savedAs, problems }
    } catch (err) {
      console.warn('Backup failed', err)
      message.value = 'Backup failed. Try again.'
    } finally {
      busy.value = false
    }
  }

  async function restore(file: File) {
    if (blocked.value) return
    busy.value = true
    message.value = 'Reading the file…'
    clearResult()
    try {
      const outcome = await restoreRuns(store, await file.text(), (done, total) => {
        message.value = `Restoring ${done} of ${total} runs…`
      })
      message.value = ''
      result.value = { action: 'restore', ...outcome }
    } catch (err) {
      if (!(err instanceof BackupError)) console.warn('Restore failed', err)
      message.value =
        err instanceof BackupError ? err.message : 'Restore failed. Nothing was lost; try again.'
    } finally {
      busy.value = false
      await countItems()
    }
  }

  /** Add runs from GPX files and zips of them (#228); shares the busy state with backup and restore */
  async function importFiles(files: readonly PickedFile[]) {
    if (blocked.value) return
    busy.value = true
    clearResult()
    message.value = files.some((f) => f.name.toLowerCase().endsWith('.zip'))
      ? 'Reading the zip…'
      : 'Reading the files…'
    try {
      const { gpx, unreadable } = await collectGpx(files)
      const target = {
        listFinished: () => run.listFinished(),
        importRun: (r: RunRecord, points: StoredPoint[]) => run.importRun(r, points),
      }
      const result = await importGpx(target, gpx, (done, total) => {
        message.value = `Importing ${done} of ${total} runs…`
      })
      message.value = importResultText({
        ...result,
        unreadable: [...unreadable, ...result.unreadable],
      })
    } catch (err) {
      console.warn('Import failed', err)
      message.value = 'Import failed. Runs imported so far are kept; try again.'
    } finally {
      busy.value = false
      await countItems()
    }
  }

  return {
    busy,
    message,
    result,
    clearResult,
    finishedCount,
    programCount,
    nothingToBackUp,
    runActive,
    blocked,
    downloadsAvailable,
    countItems,
    checkDownloads,
    backUp,
    restore,
    importFiles,
  }
})

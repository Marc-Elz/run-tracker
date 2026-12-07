import { Capacitor, registerPlugin } from '@capacitor/core'

/** Local native plugin: android/app/src/main/java/com/runtracker/app/DownloadsPlugin.java */
interface DownloadsPlugin {
  isAvailable(): Promise<{ available: boolean }>
  save(options: {
    cacheName: string
    fileName: string
    mimeType: string
  }): Promise<{ fileName: string }>
}

const Downloads = registerPlugin<DownloadsPlugin>('Downloads')

/** On the phone the file goes through the native plugin; in the browser it is a normal download */
export const savesNatively = (): boolean => Capacitor.isNativePlatform()

/** Whether "Save to Downloads" can be offered: always in the browser, Android 10+ on the phone */
export async function canSaveToDownloads(): Promise<boolean> {
  if (!savesNatively()) return true
  try {
    return (await Downloads.isAvailable()).available
  } catch {
    return false
  }
}

/**
 * Copy a file `writeCacheFile` wrote into the phone's Download folder as `fileName`. Returns the
 * name it was saved under, which Android changes when that name is taken.
 */
export async function saveToDownloads(
  cacheName: string,
  fileName: string,
  mimeType: string,
): Promise<string> {
  return (await Downloads.save({ cacheName, fileName, mimeType })).fileName
}

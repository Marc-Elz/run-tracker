/**
 * The one place that names the tile providers: MapTiler (free tier) on the phone and in dev, and
 * a keyless map of its own in the web demo (#165). To move to another provider, for example a
 * self-hosted tile server (#58), change this file only.
 */
import { mapKeySetting } from '@/lib/settings'

const STYLE_ID = 'streets-v2-dark'

/** Where to get a free key, shown next to the key field in Settings (#197) */
export const MAP_KEY_SIGNUP_URL = 'https://cloud.maptiler.com/account/keys/'
export const MAP_KEY_PROVIDER = 'MapTiler'

/** Key built into the app from `.env.local` (`VITE_MAPTILER_KEY`); not a secret, it ships inside. */
function buildKey(): string | null {
  const key = import.meta.env.VITE_MAPTILER_KEY
  return typeof key === 'string' && key.trim() !== '' ? key.trim() : null
}

/** Which key the maps use: the one typed into Settings (#197), else the build's, else none */
export function mapKeySource(settingsKey = mapKeySetting.value): 'settings' | 'build' | null {
  if (settingsKey) return 'settings'
  return buildKey() ? 'build' : null
}

/** The key the maps use, in the order of `mapKeySource` */
export function mapKey(settingsKey = mapKeySetting.value): string | null {
  return settingsKey || buildKey()
}

/**
 * Style URL for MapLibre, or null when no key is configured. The web demo uses its own map
 * instead: OpenStreetMap tiles of just the demo's two areas, made by `scripts/make-demo-map.mjs`
 * and served by the GitHub Pages site of the run-tracker-demo-map repo, with no key. The flag is
 * replaced at build time, so other builds leave that URL out.
 */
export function mapStyleUrl(key: string | null = mapKey()): string | null {
  if (import.meta.env.VITE_DEMO === 'true') {
    return 'https://marc-elz.github.io/run-tracker-demo-map/style.json'
  }
  return key
    ? `https://api.maptiler.com/maps/${STYLE_ID}/style.json?key=${encodeURIComponent(key)}`
    : null
}

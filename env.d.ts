/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** MapTiler API key for the run map; set it in `.env.local` (see `.env.example`) */
  readonly VITE_MAPTILER_KEY?: string
  /** 'true' only in the web demo build for GitHub Pages (#162): sample data and a banner */
  readonly VITE_DEMO?: string
}

/** Which code this build is made from (#288) */
interface BuildInfo {
  version: string
  /** Short hash, null when built without git */
  commit: string | null
  branch: string | null
  /** Built with uncommitted changes, so the commit doesn't tell the whole story */
  dirty: boolean
}

/** Filled in by `define` in vite.config.ts */
declare const __BUILD_INFO__: BuildInfo

import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath, URL } from 'node:url'

import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import vueDevTools from 'vite-plugin-vue-devtools'

const root = fileURLToPath(new URL('./', import.meta.url))

/** A git command's output, or null when it fails (no git, or not a repository) */
function git(...args: string[]): string | null {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' })
  return r.error || r.status !== 0 ? null : r.stdout.trim()
}

/**
 * The branch being built. PRs are tested from a detached HEAD, which has no branch of its own, so
 * then take a branch on origin that points at the same commit.
 */
function currentBranch(): string | null {
  const local = git('branch', '--show-current')
  if (local) return local
  const remote = git('for-each-ref', '--points-at', 'HEAD', '--format=%(refname)', 'refs/remotes/origin')
  const names = (remote ?? '')
    .split('\n')
    .map((ref) => ref.replace('refs/remotes/origin/', ''))
    .filter((name) => name && name !== 'HEAD')
  return names.includes('main') ? 'main' : (names[0] ?? null)
}

/** Which code this build is made from (#288); the type is `BuildInfo` in env.d.ts */
function readBuildInfo() {
  const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
  return {
    version: version as string,
    commit: git('rev-parse', '--short=7', 'HEAD'),
    branch: currentBranch(),
    dirty: Boolean(git('status', '--porcelain')),
  }
}

const buildInfo = readBuildInfo()

/** Puts the same facts in the build as a file, so `npm run phone:status` can read them from an APK */
function buildInfoFile(): Plugin {
  return {
    name: 'build-info-file',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'build-info.json',
        source: JSON.stringify(buildInfo),
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    vue(),
    vueDevTools(),
    buildInfoFile(),
  ],
  define: {
    __BUILD_INFO__: JSON.stringify(buildInfo),
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
})

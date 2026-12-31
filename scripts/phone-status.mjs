// Shows which code each copy of the app on the connected phone was built from (#288).
// Only reads from the phone. Works on Windows and Linux.
// Usage: npm run phone:status
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { strFromU8, unzipSync } from 'fflate'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

const COPIES = [
  { name: 'Run Tracker', id: 'com.runtracker.app' },
  { name: 'Run Tracker DEV', id: 'com.runtracker.app.dev' },
  { name: 'Run Tracker FEAT', id: 'com.runtracker.app.feat' },
]

/** What ends up in the app. A commit that only touches other files needs no reinstall. */
const APP_PATHS = [
  'src',
  'public',
  'android',
  'index.html',
  'package.json',
  'package-lock.json',
  'vite.config.ts',
  'capacitor.config.ts',
  ':(exclude)**/__tests__/**',
]

function fail(message) {
  console.error(`✗ ${message}`)
  process.exit(1)
}

/** A command's output, or null when it fails. git, gh and adb are real programs on Windows too, so no shell. */
function run(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', cwd: root })
  return r.error || r.status !== 0 ? null : r.stdout.trim()
}
const git = (...args) => run('git', args)

// ---- Phone ----
function findAdb() {
  if (run('adb', ['version']) !== null) return 'adb'
  const file = process.platform === 'win32' ? 'adb.exe' : 'adb'
  return [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Android', 'Sdk'),
    join(homedir(), 'Android', 'Sdk'),
    join(homedir(), 'Library', 'Android', 'sdk'),
  ]
    .filter(Boolean)
    .map((sdk) => join(sdk, 'platform-tools', file))
    .find((path) => existsSync(path))
}

const adbCmd = findAdb()
if (!adbCmd) fail('adb not found. Run `npm run doctor` for how to install it.')

const devices = (run(adbCmd, ['devices']) ?? '')
  .split(/\r?\n/)
  .slice(1)
  .map((line) => line.split('\t'))
const ready = devices.filter(([, state]) => state === 'device')
if (ready.length === 0) {
  fail(
    devices.some(([, state]) => state === 'unauthorized')
      ? 'The phone has not allowed this PC. Unlock it and accept "Allow USB debugging?".'
      : 'No phone connected. Plug it in with USB debugging on, then try again.',
  )
}
if (ready.length > 1) fail(`${ready.length} devices connected. Leave only the phone connected.`)
const serial = ready[0][0]
const adb = (...args) => run(adbCmd, ['-s', serial, ...args])

/** build-info.json from an installed APK, or null for a build from before #288 */
function readBuildInfo(apkOnPhone, tempDir) {
  const local = join(tempDir, 'app.apk')
  if (adb('pull', apkOnPhone, local) === null) throw new Error('could not copy the app from the phone')
  const entry = 'assets/public/build-info.json'
  const files = unzipSync(readFileSync(local), { filter: (file) => file.name === entry })
  return files[entry] ? JSON.parse(strFromU8(files[entry])) : null
}

// ---- Compare with main ----
function compareWithMain(info) {
  if (git('cat-file', '-e', `${info.commit}^{commit}`) === null) {
    return 'commit not on this PC, so not compared (built on another PC and not pushed?)'
  }
  // Compare the files, not the history: after a squash merge a branch's commits are never in main
  const changed = git('diff', '--name-only', info.commit, 'origin/main', '--', ...APP_PATHS)
  if (changed === null) return 'could not compare with origin/main'
  const note = info.dirty ? ' (not counting its uncommitted changes)' : ''
  if (changed === '') return `same app code as origin/main${note}`

  const count = (range) => Number(git('rev-list', '--count', range, '--', ...APP_PATHS))
  const missing = count(`${info.commit}..origin/main`)
  const extra = count(`origin/main..${info.commit}`)
  const parts = []
  if (missing) parts.push(`${missing} app commit(s) on main are not in it`)
  if (extra) parts.push(`${extra} app commit(s) of its own`)
  return `differs from origin/main: ${parts.join(', ')}${note}`
}

// ---- Report ----
if (git('fetch', '--quiet', 'origin') === null) {
  console.log('! Could not fetch from GitHub; comparing with the last known origin/main.')
}
console.log(`origin/main: ${git('log', '-1', '--format=%h %s', 'origin/main') ?? 'unknown'}`)

const tempDir = mkdtempSync(join(tmpdir(), 'phone-status-'))
try {
  for (const { name, id } of COPIES) {
    console.log(`\n${name} (${id})`)
    const apk = adb('shell', 'pm', 'path', id)?.match(/^package:(.*base\.apk)\s*$/m)?.[1]
    if (!apk) {
      console.log('  not installed')
      continue
    }
    const installed = adb('shell', 'dumpsys', 'package', id)?.match(/lastUpdateTime=(.+)/)?.[1]
    console.log(`  installed  ${installed?.trim() ?? 'unknown'}`)
    try {
      const info = readBuildInfo(apk, tempDir)
      if (!info?.commit) {
        console.log('  built from commit unknown (built before #288, or without git)')
        continue
      }
      const dirty = info.dirty ? ' + uncommitted changes' : ''
      console.log(`  built from ${info.commit} on ${info.branch ?? 'no branch'}${dirty}`)
      console.log(`  ${compareWithMain(info)}`)
    } catch (e) {
      console.log(`  could not read the build: ${e.message}`)
    }
  }
} finally {
  rmSync(tempDir, { recursive: true, force: true })
}

const prs = run('gh', ['pr', 'list', '--json', 'number,title', '--template', '{{range .}}  #{{.number}} {{.title}}\n{{end}}'])
console.log('\nOpen PRs')
console.log(prs === null ? '  could not ask GitHub (gh)' : prs === '' ? '  none' : `  ${prs}`)

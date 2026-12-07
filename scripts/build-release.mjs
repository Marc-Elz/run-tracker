// Builds the signed release APK (#180): release/run-tracker-<version>.apk, without a MapTiler key.
// Usage: npm run android:release. Needs android/keystore.properties (see keystore.properties.example).
// No dependencies, works on Windows and Linux.
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const isWin = process.platform === 'win32'

function fail(message) {
  console.error(`\n✗ ${message}`)
  process.exit(1)
}

/** Runs a command with its output shown; stops the build when it fails. */
function step(title, cmd, args, cwd = root) {
  console.log(`\n▶ ${title}`)
  // On Windows npx and gradlew.bat need a shell; pass one command string to avoid Node's args+shell warning
  const r = isWin
    ? spawnSync([cmd, ...args].join(' '), { stdio: 'inherit', shell: true, cwd })
    : spawnSync(cmd, args, { stdio: 'inherit', cwd })
  if (r.error || r.status !== 0) fail(`${title} failed`)
}

/** `KEY=value` lines (dotenv and .properties files), surrounding quotes removed */
function parseKeyValues(text) {
  const entries = text
    .split(/\r?\n/)
    .map((line) => line.match(/^\s*([\w.]+)\s*=\s*(.*?)\s*$/))
    .filter(Boolean)
    .map(([, key, value]) => [key, value.replace(/^(['"])(.*)\1$/, '$2')])
  return Object.fromEntries(entries)
}

/** A dotenv file's values, or {} if it doesn't exist */
function readEnv(file) {
  const path = join(root, file)
  return existsSync(path) ? parseKeyValues(readFileSync(path, 'utf8')) : {}
}

function filesUnder(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? filesUnder(path) : [path]
  })
}

// ---- 1. Version and signing key ----
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const propsFile = join(root, 'android', 'keystore.properties')
if (!existsSync(propsFile)) {
  fail(
    'android/keystore.properties not found. Copy android/keystore.properties.example, fill in the passwords, ' +
      'and put the release keystore where it points (see the README, "Build a release").',
  )
}
const props = parseKeyValues(readFileSync(propsFile, 'utf8'))
for (const key of ['storeFile', 'storePassword', 'keyAlias', 'keyPassword']) {
  if (!props[key]) fail(`${key} is empty in android/keystore.properties`)
}
const storeFile = props.storeFile.replace(/^~/, homedir())
if (!existsSync(storeFile)) fail(`Release keystore not found at ${storeFile} (storeFile in android/keystore.properties)`)
console.log(`Building Run Tracker ${version}, signed with ${storeFile}`)

// ---- 2. Web app, in release mode (.env.release blanks the map key) ----
step('Type-check', 'npm', ['run', 'type-check'])
step('Build the web app (release mode)', 'npx', ['vite', 'build', '--mode', 'release'])

// The release ships without a MapTiler key (#197). Look for every key this PC could have built in:
// .env.release.local and the shell's VITE_MAPTILER_KEY would both win over .env.release.
const knownKeys = [
  readEnv('.env').VITE_MAPTILER_KEY,
  readEnv('.env.local').VITE_MAPTILER_KEY,
  readEnv('.env.release.local').VITE_MAPTILER_KEY,
  process.env.VITE_MAPTILER_KEY,
].filter((key) => key && key.trim() !== '')
const leaks = filesUnder(join(root, 'dist')).filter((file) => {
  const text = readFileSync(file, 'latin1')
  return knownKeys.some((key) => text.includes(key.trim()))
})
if (leaks.length > 0) {
  fail(`A MapTiler key is inside the build (${leaks.map((f) => f.slice(root.length + 1)).join(', ')}). Remove it from the shell or .env.release.local.`)
}
console.log(`\n✓ No MapTiler key in dist/ (checked ${knownKeys.length} known key${knownKeys.length === 1 ? '' : 's'})`)

// ---- 3. Android APK, signed by Gradle with the release key ----
step('Copy the web app into the Android project', 'npx', ['cap', 'sync', 'android'])
const androidDir = join(root, 'android')
step('Build the signed release APK', isWin ? 'gradlew.bat' : './gradlew', ['assembleLiveRelease'], androidDir)

const apkDir = join(androidDir, 'app', 'build', 'outputs', 'apk', 'live', 'release')
const builtApk = join(apkDir, 'app-live-release.apk')
if (!existsSync(builtApk)) {
  fail(`No signed APK at ${builtApk}. Found: ${existsSync(apkDir) ? readdirSync(apkDir).join(', ') : 'nothing'}`)
}
const outDir = join(root, 'release')
mkdirSync(outDir, { recursive: true })
const outApk = join(outDir, `run-tracker-${version}.apk`)
copyFileSync(builtApk, outApk)

// ---- 4. Check the signature with apksigner from the newest SDK build-tools ----
const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT
const buildTools = sdk ? join(sdk, 'build-tools') : null
const newest =
  buildTools && existsSync(buildTools)
    ? readdirSync(buildTools).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1)
    : null
const apksigner = newest ? join(buildTools, newest, isWin ? 'apksigner.bat' : 'apksigner') : null
if (!apksigner || !existsSync(apksigner)) {
  console.log(`\n! apksigner not found (set ANDROID_HOME); signature not checked.`)
} else {
  const r = isWin
    ? spawnSync(`"${apksigner}" verify --print-certs "${outApk}"`, { encoding: 'utf8', shell: true })
    : spawnSync(apksigner, ['verify', '--print-certs', outApk], { encoding: 'utf8' })
  if (r.status !== 0) fail(`apksigner says the APK is not signed correctly:\n${r.stdout}${r.stderr}`)
  const digest = r.stdout.match(/certificate SHA-256 digest:\s*([0-9a-f]+)/i)?.[1]
  // Same format as keytool and `npm run doctor`, so the two can be compared by eye
  const fingerprint = digest?.toUpperCase().match(/../g).join(':')
  console.log(`\n✓ Signed. Certificate SHA256 ${fingerprint ?? '(not found in apksigner output)'}`)
  console.log('  Compare it with "Release keystore" in `npm run doctor`; every release must use this same key.')
}
console.log(`\n✓ ${outApk.slice(root.length + 1)}`)

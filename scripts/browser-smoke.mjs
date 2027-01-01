// Browser smoke test of the flows that only need a browser: tab bar, a run with the dev GPS
// simulator, the run summary with its map, History, GPX download, training programs, backup and restore, test runs, GPX import, Settings. Starts the dev server itself, no setup beyond
// `npx playwright install chromium`. Not part of the pre-PR checks; run it when a change touches these flows.
// Usage: npm run test:browser   (SHOTS=<dir> saves screenshots of Settings, the training screens and the finished run)
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createServer } from 'vite'
import { chromium } from 'playwright'
import { strToU8, zipSync } from 'fflate'

// A git worktree under .claude/worktrees without its own node_modules resolves packages from the parent repo, and Vite then
// refuses to serve MapLibre's worker file from outside the worktree ("e.endsWith is not a function", #90). Fail early instead.
if (!existsSync(new URL('../node_modules', import.meta.url))) {
  console.error('No node_modules in this checkout. Run `npm install` here first (each git worktree needs its own).')
  process.exit(2)
}

// The Training screen's program row; the Timer link above it is a .row too (#186)
const PROGRAM_ROW = 'main.page .row:not(.timer-row)'
// Settings has two file inputs: restore (JSON) and GPX import (#228)
const RESTORE_INPUT = '.settings input[accept*="json"]'
const IMPORT_INPUT = '.settings input[multiple]'

/** A GPX track shaped like a Runkeeper export: ten points 5 s apart, from `start` (ISO, UTC) */
function sampleGpx(start, name) {
  const t0 = Date.parse(start)
  const points = Array.from(
    { length: 10 },
    (_, i) =>
      `<trkpt lat="${(53.15 + i * 0.0001).toFixed(6)}" lon="6.38"><time>${new Date(t0 + i * 5000).toISOString()}</time></trkpt>`,
  ).join('')
  return `<?xml version="1.0"?><gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>${name}</name><time>${start}</time><trkseg>${points}</trkseg></trk></gpx>`
}
const shots = process.env.SHOTS
if (shots) mkdirSync(shots, { recursive: true })

const failures = []
const check = (name, pass, detail = '') => {
  console.log(`${pass ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`)
  if (!pass) failures.push(name)
}

const server = await createServer({ server: { port: 0, host: '127.0.0.1' }, logLevel: 'error' })
await server.listen()
const url = server.resolvedUrls.local[0]

let browser
try {
  browser = await chromium.launch()
} catch (err) {
  console.error('Could not start Chromium. Run `npx playwright install chromium` once.\n', err.message)
  await server.close()
  process.exit(2)
}

try {
  const context = await browser.newContext({ viewport: { width: 360, height: 740 }, acceptDownloads: true })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  // A failed MapTiler request says why in its body (Invalid key / Missing key / Key usage restricted); a bare 403 doesn't.
  const mapTilerFailures = []
  page.on('response', async (r) => {
    if (!new URL(r.url()).hostname.endsWith('maptiler.com') || r.status() < 400) return
    // Chromium hides the body of a CORS-blocked error from the page, so ask again from Node with the page's Referer.
    const again = await fetch(r.url(), { headers: { Referer: url } }).catch(() => null)
    const body = ((await again?.text().catch(() => '')) ?? '').trim().slice(0, 60)
    mapTilerFailures.push(`${r.status()} ${body}`.trim())
  })
  const tabBar = () => page.locator('nav').count()

  await page.goto(url)
  await page.waitForSelector('main.run')
  const tabs = (await page.locator('nav a').allTextContents()).map((t) => t.trim())
  check('tab bar has Run, History, Trends, Training, Settings', tabs.join() === 'Run,History,Trends,Training,Settings', tabs.join())

  // Settings and History
  await page.locator('nav a', { hasText: 'Settings' }).click()
  await page.waitForSelector('.settings')
  const settings = await page.locator('.settings').innerText()
  check('Settings shows phone-only rows in the browser', settings.includes('Only available on the phone'))
  check('Settings shows metric units', settings.includes('Metric (km, min/km)'))
  check(
    'Settings has no permission buttons in the browser',
    (await page.locator('.settings .row:not(.cues):not(.coaching):not(.auto-pause):not(.run-period):not(.map-key):not(.backup) button').count()) === 0,
  )
  check(
    'Save to Downloads and Share… are disabled before the first run or program',
    (await page.getByRole('button', { name: 'Save to Downloads', exact: true }).isDisabled()) &&
      (await page.getByRole('button', { name: 'Share…', exact: true }).isDisabled()),
  )
  check('no horizontal scroll at 360 px', !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)))
  if (shots) await page.screenshot({ path: join(shots, 'settings.png') })

  // Map key (#197): shown while the field is edited, dots otherwise; cleared again so the maps below use the build key
  await page.getByRole('button', { name: 'Change map key' }).click()
  const keyField = page.getByRole('textbox', { name: 'Map key' })
  const dots = () => keyField.evaluate((el) => getComputedStyle(el).getPropertyValue('-webkit-text-security'))
  await keyField.fill('smoke-test-key')
  check('the map key shows while it is edited', (await dots()) === 'none', await dots())
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  check('a saved map key is masked', (await dots()) === 'disc', await dots())
  await keyField.focus()
  check('tapping the field reveals the map key', (await dots()) === 'none', await dots())
  await page.getByRole('button', { name: 'Clear', exact: true }).click()
  check('Clear empties the map key', (await keyField.inputValue()) === '')
  await page.locator('nav a', { hasText: 'History' }).click()
  check('History is empty before the first run', (await page.locator('main').innerText()).includes('No runs yet'))

  // A run with the dev GPS simulator: start, pause/resume, stop
  await page.locator('nav a', { hasText: 'Run' }).click()
  await page.waitForSelector('main.run')
  check('Simulate GPS is on by default in dev', await page.locator('.dev input').isChecked())
  await page.getByRole('button', { name: 'Start', exact: true }).click()
  await page.waitForSelector('main.run[data-status="running"]')
  check('tab bar hidden while running', (await tabBar()) === 0)
  await page.waitForTimeout(7000)
  const km = Number(await page.locator('.stat--distance .stat__value').innerText())
  check('distance counts up with the simulator', km > 0, `${km} km`)
  await page.getByRole('button', { name: 'Pause' }).click()
  check('tab bar hidden while paused', (await tabBar()) === 0)
  await page.getByRole('button', { name: 'Resume' }).click()
  await page.waitForTimeout(3000)
  // Auto-pause (#154): standing still pauses the run, moving on resumes it
  await page.getByLabel('Stand still (simulated GPS)').check()
  await page.waitForSelector('main.run[data-status="paused"]', { timeout: 15000 })
  const autoText = await page.locator('main.run').innerText()
  check('Stand still auto-pauses, shown apart from a manual pause', autoText.includes('Auto-paused'))
  check(
    'auto-paused offers Pause, Resume and Stop',
    ['Pause', 'Resume', 'Stop'].every((n) => autoText.includes(n)),
  )
  check('no horizontal scroll while auto-paused', !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)))
  await page.getByLabel('Stand still (simulated GPS)').uncheck()
  await page.waitForSelector('main.run[data-status="running"]', { timeout: 15000 })
  check('moving on resumes by itself', !(await page.locator('main.run').innerText()).includes('Auto-paused'))
  await page.waitForTimeout(2000)
  await page.getByRole('button', { name: 'Pause' }).click()
  await page.getByRole('button', { name: 'Stop' }).click()
  // Stop saves the run and opens its summary
  await page.waitForSelector('main.summary .stats')
  check('Stop opens the run summary', /\/run\/[0-9a-f-]{36}$/.test(page.url()), page.url())
  check('tab bar is back on the summary', (await tabBar()) === 1)
  const stats = await page.locator('.summary .stats').innerText()
  check('summary shows distance, time, moving time, avg pace and moving pace', ['distance', 'time', 'moving time', 'avg pace', 'moving pace'].every((l) => stats.toLowerCase().includes(l)), stats.replace(/\n+/g, ' '))
  check('summary distance is not zero', Number(await page.locator('.summary .stat__value').first().innerText()) > 0)
  await page.waitForSelector('.route-map__canvas canvas', { timeout: 10000 })
  check('route map renders a canvas', (await page.locator('.route-map__canvas canvas').count()) === 1)
  const mapMessage = await page.locator('.route-map__problem').allInnerTexts()
  console.log(`INFO map message: ${mapMessage.join(' | ') || '(none)'}`)
  check('no horizontal scroll on the summary', !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)))
  // The auto-pause from "Stand still" is listed with its time and length (#154)
  const pauseRows = page.locator('[aria-label="Auto-pauses"] button.pause')
  check('summary lists the auto-pause', (await pauseRows.count()) === 1, await page.locator('[aria-label="Auto-pauses"]').innerText().catch(() => '(none)'))
  await pauseRows.first().click()
  check('tapping an auto-pause row selects it', (await pauseRows.first().getAttribute('aria-pressed')) === 'true')
  await page.waitForTimeout(800) // the map eases to the pause
  if (process.env.SMOKE_SCREENSHOT) await page.locator('.route-map').screenshot({ path: process.env.SMOKE_SCREENSHOT })
  // Five stats in three columns: each value must still fit its column at 360 px (#65)
  const clipped = await page.evaluate(() =>
    [...document.querySelectorAll('.summary .stat')]
      .map((tile) => ({
        label: tile.querySelector('.stat__label').innerText,
        value: tile.querySelector('.stat__value').innerText,
        over: tile.querySelector('.stat__value').scrollWidth - tile.querySelector('.stat__value').clientWidth,
      }))
      .filter((stat) => stat.over > 0),
  )
  check('no stat value is clipped at 360 px', clipped.length === 0, clipped.map((s) => `${s.label} ${s.value} +${s.over}px`).join(', '))
  // The simulated run lasts seconds; a real one passes an hour and formats as "1:02:05" (#65)
  const hourSlack = await page.evaluate(() => {
    const tile = document.querySelector('.summary .stat')
    const value = tile.querySelector('.stat__value')
    const before = value.innerText
    value.innerText = '1:02:05'
    const slack = Math.round(tile.clientWidth - value.scrollWidth)
    value.innerText = before
    return slack
  })
  check('an hour-long time still fits its column at 360 px', hourSlack >= 0, `${hourSlack}px to spare`)
  if (shots) await page.screenshot({ path: join(shots, 'summary.png') })
  // Tapping a pace stat switches both and the splits to km/h, and back (#218)
  const paceStats = page.locator('.summary .stat--button')
  const splitPace = page.locator('.summary .split__pace').first()
  await paceStats.first().click()
  const speedTiles = await paceStats.evaluateAll((tiles) =>
    tiles.map((tile) => ({ text: tile.innerText.replace(/\n+/g, ' '), over: tile.scrollWidth - tile.clientWidth })),
  )
  check('tapping the pace shows speed in both stats', speedTiles.length === 2 && speedTiles.every((t) => /^\d+\.\d .*speed \(km\/h\)$/i.test(t.text)), speedTiles.map((t) => t.text).join(' | '))
  check('the speed stats fit their columns at 360 px', speedTiles.every((t) => t.over <= 0))
  check('the splits show km/h too', (await splitPace.innerText()).endsWith(' km/h'), await splitPace.innerText())
  if (shots) await page.screenshot({ path: join(shots, 'summary-speed.png') })
  await paceStats.last().click()
  check('tapping again shows pace', (await splitPace.innerText()).endsWith(' /km') && (await paceStats.first().innerText()).toLowerCase().includes('pace'))

  // GPX download
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export GPX' }).click(),
  ])
  const name = download.suggestedFilename()
  check('GPX file name is run-YYYY-MM-DD-HHmm.gpx', /^run-\d{4}-\d{2}-\d{2}-\d{4}\.gpx$/.test(name), name)
  const xml = readFileSync(await download.path(), 'utf8')
  const segments = (xml.match(/<trkseg>/g) ?? []).length
  const points = (xml.match(/<trkpt /g) ?? []).length
  check('GPX has one segment per resume, manual and auto', segments === 3, `${segments} segments, ${points} points`)
  check('GPX points have UTC times', points > 5 && !/<trkpt [^>]*><(?!ele|time)/.test(xml) && /<time>\d{4}-\d{2}-\d{2}T[\d:.]+Z<\/time>/.test(xml))

  // Summary export (#302), from the run here and from the History list below
  const downloadSummary = async (format) => {
    await page.getByRole('button', { name: format, exact: true }).click()
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Share', exact: true }).click(),
    ])
    return { name: file.suggestedFilename(), text: readFileSync(await file.path(), 'utf8') }
  }
  const checkSummaryExport = async (where) => {
    const csv = await downloadSummary('CSV')
    check(`${where} exports a CSV summary of one run`, /^run-summary-[\d-]+\.csv$/.test(csv.name) && csv.text.trim().split('\n').length === 2, csv.text)
    const json = await downloadSummary('JSON')
    const runs = JSON.parse(json.text).runs
    check(`${where} exports a JSON summary with splits`, json.name.endsWith('.json') && runs.length === 1 && Array.isArray(runs[0].splits), json.text)
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.getByRole('button', { name: 'Copy', exact: true }).click()
    await page.getByText('Copied', { exact: true }).waitFor()
    check(`${where} copies the same text`, (await page.evaluate(() => navigator.clipboard.readText())) === json.text)
    if (shots) await page.screenshot({ path: join(shots, `export-${where}.png`) })
    await page.getByRole('button', { name: 'Close', exact: true }).click()
  }
  const tightButtons = await page.evaluate(() => [...document.querySelectorAll('.summary .actions .btn')].filter((b) => b.scrollWidth > b.clientWidth).length)
  check('the summary buttons fit at 360 px', tightButtons === 0)
  if (shots) {
    await page.locator('.summary .actions').scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(shots, 'summary-actions.png') })
  }
  await page.getByRole('button', { name: 'Export summary' }).click()
  await checkSummaryExport('summary')

  // Training: a program with one session, which the backup below then holds too
  await page.locator('nav a', { hasText: 'Training' }).click()
  await page.waitForSelector('main.page')
  check('Training is empty at first', (await page.locator('main').innerText()).includes('No training programs yet'))
  await page.getByRole('link', { name: '+ New program' }).click()
  await page.locator('#program-name').fill('Half marathon')
  await page.locator('#program-goal').fill('Sub 2:00')
  if (shots) await page.screenshot({ path: join(shots, 'program-form.png') })
  await page.locator('form').getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByText('Sub 2:00 · 8 weeks').waitFor()
  check('a new program opens with its weeks', (await page.locator('.week').count()) === 8)
  await page.getByRole('link', { name: '+ Add session to week 1' }).click()
  await page.getByRole('button', { name: 'Intervals' }).click()
  await page.locator('#session-title').fill('6×400 m')
  check('session editor has no horizontal scroll at 360 px', !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)))
  if (shots) await page.screenshot({ path: join(shots, 'session-editor.png') })
  await page.locator('form').getByRole('button', { name: 'Save', exact: true }).click()
  await page.locator('.week').first().getByText('6×400 m').waitFor()
  check('the session is listed in its week', (await page.locator('.week').first().innerText()).includes('Intervals'))
  check('program has no horizontal scroll at 360 px', !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)))
  if (shots) await page.screenshot({ path: join(shots, 'program.png'), fullPage: true })

  // Steps: warm-up, a repeat (starts with one run), cool-down; then drag the cool-down into the repeat
  // A session opens in its read-only view (#147); Edit leads to the editor
  await page.locator('.week').first().getByText('6×400 m').click()
  await page.getByRole('heading', { name: '6×400 m' }).waitFor()
  check('session view has no form inputs', (await page.locator('main input, main textarea').count()) === 0)
  await page.getByRole('link', { name: 'Edit', exact: true }).click()
  await page.getByRole('heading', { name: 'Edit session' }).waitFor()
  const addStep = async (kind, time) => {
    await page.getByRole('button', { name: '+ Add step', exact: true }).click()
    await page.getByRole('button', { name: kind, exact: true }).click()
    if (time) {
      await page.getByRole('button', { name: 'Time', exact: true }).click()
      await page.locator('#step-target-value').fill(time)
    }
    await page.locator('form').getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByRole('heading', { name: 'Edit session' }).waitFor()
  }
  // A short warm-up, so the run below can watch the step panel move on (#101)
  await addStep('Warm-up', '0:05')
  await addStep('Repeat')
  await addStep('Cool-down', '5:00')
  const stepTexts = () => page.locator('.step__text').allInnerTexts()
  check(
    'steps are listed, the repeat holding its run',
    (await stepTexts()).join('|') === 'Warm-up 0:05|2× · 1 step|Run|Cool-down 5:00',
    (await stepTexts()).join('|'),
  )
  // The screen scrolls inside .page: bring both handles on screen before measuring them
  await page.locator('.step__handle').last().scrollIntoViewIfNeeded()
  const from = await page.locator('.step__handle').last().boundingBox()
  const to = await page.locator('.step-list--inner .step__handle').first().boundingBox()
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  for (let i = 1; i <= 10; i++) {
    await page.mouse.move(from.x + from.width / 2, from.y + ((to.y - from.y) * i) / 10 + 4)
    await page.waitForTimeout(30)
  }
  await page.mouse.up()
  await page.getByText('2× · 2 steps').waitFor()
  check(
    'dragging the cool-down into the repeat saves the new order',
    (await stepTexts()).join('|') === 'Warm-up 0:05|2× · 2 steps|Cool-down 5:00|Run',
    (await stepTexts()).join('|'),
  )
  check('session editor with steps has no horizontal scroll at 360 px', !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)))
  if (shots) await page.screenshot({ path: join(shots, 'session-steps.png'), fullPage: true })
  await page.getByRole('button', { name: '‹ Cancel' }).click()
  await page.getByRole('heading', { name: '6×400 m' }).waitFor()
  check(
    'Cancel returns to the session view, which lists the steps in their new order',
    (await stepTexts()).join('|') === 'Warm-up 0:05|2× · 2 steps|Cool-down 5:00|Run',
    (await stepTexts()).join('|'),
  )
  check('session view has no horizontal scroll at 360 px', !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)))
  const runButton = await page.getByRole('button', { name: 'Run this session' }).boundingBox()
  const viewport = page.viewportSize()
  check('Run this session is in view without scrolling', runButton !== null && runButton.y + runButton.height <= viewport.height, JSON.stringify(runButton))
  if (shots) await page.screenshot({ path: join(shots, 'session-view.png'), fullPage: true })
  await page.getByRole('button', { name: '‹ Back' }).click()
  await page.locator('.week').first().waitFor()

  // Picking, not typing (#143): warm-up 5:00, 8× (run 1:00, walk 1:30), cool-down 5:00 in week 2,
  // with every tap counted and nothing typed. It is deleted again, so the run below is unchanged.
  let taps = 0
  const tap = async (locator) => {
    taps++
    await locator.click()
  }
  const btn = (name) => page.getByRole('button', { name, exact: true })
  const heading = (name) => page.getByRole('heading', { name }).waitFor()
  await tap(page.getByRole('link', { name: '+ Add session to week 2' }))
  await tap(btn('Run/walk'))
  await tap(btn('+ Add step'))
  await heading('New step')
  // The wireframe's open question: is Save in reach on a short phone? The top bar's Save always is;
  // where the form's own buttons land is logged, to compare with the phone
  const topSave = await page.locator('header').getByRole('button', { name: 'Save', exact: true }).boundingBox()
  check('a new step has Save in view at 360×640', topSave !== null && topSave.y + topSave.height <= 640, JSON.stringify(topSave))
  const bottomOf = async (name) => {
    const box = await page.locator('form').getByRole('button', { name, exact: true }).boundingBox()
    return box && Math.round(box.y + box.height)
  }
  const tabTop = Math.round((await page.locator('nav').boundingBox())?.y ?? 0)
  console.log(`INFO new step at 360 px: form Save ends at ${await bottomOf('Save')} px, Save and add next at ${await bottomOf('+ Save and add next')} px, tab bar starts at ${tabTop} px`)
  check('step editor has no horizontal scroll at 360 px', !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)))
  if (shots) await page.screenshot({ path: join(shots, 'step-new.png') })
  await tap(btn('5:00'))
  await tap(btn('+ Save and add next'))
  await tap(btn('Repeat'))
  for (let i = 0; i < 6; i++) await tap(btn('More times'))
  await tap(btn('+ Save and add next'))
  await heading('New step in repeat')
  await tap(btn('1:00'))
  await tap(btn('+ Save and add next'))
  await page.locator('button[aria-pressed="true"]', { hasText: 'Walk' }).waitFor()
  await tap(btn('1:30'))
  await tap(page.locator('form').getByRole('button', { name: 'Save', exact: true }))
  await heading('Edit session')
  await tap(btn('+ Add step'))
  await page.locator('button[aria-pressed="true"]', { hasText: 'Cool-down' }).waitFor()
  await tap(btn('5:00'))
  await tap(page.locator('form').getByRole('button', { name: 'Save', exact: true }))
  await heading('Edit session')
  check(
    'a session is built from taps alone',
    (await stepTexts()).join('|') === 'Warm-up 5:00|8× · 2 steps|Run 1:00|Walk 1:30|Cool-down 5:00',
    (await stepTexts()).join('|'),
  )
  check('the empty title shows the generated name', (await page.locator('#session-title').getAttribute('placeholder')) === '8× run 1:00 / walk 1:30')
  await tap(btn('‹ Cancel'))
  const week2 = page.locator('.week').nth(1)
  await week2.getByText('8× run 1:00 / walk 1:30').waitFor()
  console.log(`  taps to build the session: ${taps}, nothing typed`)
  check('the program lists the session by its generated name, built in 21 taps', taps === 21, `${taps} taps`)
  // Removing a session is in its editor (#150), and leaves past its view to the program
  await week2.getByText('8× run 1:00 / walk 1:30').click()
  check('the session view offers no remove', (await page.getByRole('button', { name: 'Remove from program' }).count()) === 0)
  await page.getByRole('link', { name: 'Edit', exact: true }).click()
  await btn('Remove from program').click()
  await page.getByRole('alertdialog').getByText('Remove 8× run 1:00 / walk 1:30 from week 2?').waitFor()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove', exact: true }).click()
  await page.locator('.week').nth(1).getByText('No sessions').waitFor()
  check('removing lands on the program, with the removed session not one Back away', !/\/session\//.test((await page.evaluate(() => history.state?.back)) ?? ''), await page.evaluate(() => history.state?.back))

  await page.getByRole('button', { name: '‹ Back' }).click()
  await page.waitForSelector(PROGRAM_ROW)
  check('Training lists the program',(await page.locator(PROGRAM_ROW).innerText()).includes('1 session'))
  if (shots) await page.screenshot({ path: join(shots, 'training.png') })

  // Backup: download the file from Settings (checked below after Delete, by restoring it)
  await page.locator('nav a', { hasText: 'Settings' }).click()
  await page.waitForSelector('.settings')
  const [backupDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Save to Downloads', exact: true }).click(),
  ])
  const backupName = backupDownload.suggestedFilename()
  check('backup file is run-tracker-backup-YYYY-MM-DD-HHMM.json', /^run-tracker-backup-\d{4}-\d{2}-\d{2}-\d{4}\.json$/.test(backupName), backupName)
  const backupPath = await backupDownload.path()
  const backup = JSON.parse(readFileSync(backupPath, 'utf8'))
  check(
    'backup holds the one finished run with its points',
    backup.format === 'run-tracker-backup' && backup.runs.length === 1 && backup.runs[0].points.length > 5,
    `${backup.runs.length} run(s)`,
  )
  check(
    'backup holds the program with its session',
    backup.version === 2 && backup.programs.length === 1 && backup.programs[0].sessions.length === 1,
  )
  check('Settings says what was backed up', (await page.locator('.settings').innerText()).includes('Backed up 1 run, 1 program'))

  // The run is listed in History and opens from there; Delete asks first
  await page.locator('nav a', { hasText: 'History' }).click()
  await page.waitForSelector('.history .row')
  check('History lists the run', (await page.locator('.history .row').count()) === 1)
  if (shots) await page.screenshot({ path: join(shots, 'history-export-button.png') })
  await page.getByRole('button', { name: 'Export', exact: true }).click()
  await checkSummaryExport('history')
  await page.locator('.history .row').click()
  await page.waitForSelector('main.summary .stats')
  check('a past run opens in the summary', /\/run\//.test(page.url()))
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  check('Delete asks for confirmation', await page.getByRole('alertdialog').isVisible())
  await page.getByRole('alertdialog').getByRole('button', { name: 'Keep' }).click()
  check('Keep closes the dialog', (await page.getByRole('alertdialog').count()) === 0)
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
  await page.waitForSelector('.history')
  check('Delete removes the run and returns to History', (await page.locator('main').innerText()).includes('No runs yet'))

  // Restore the backup: the run comes back, a second restore adds nothing
  await page.locator('nav a', { hasText: 'Settings' }).click()
  await page.waitForSelector('.settings')
  await page.locator(RESTORE_INPUT).setInputFiles(backupPath)
  // The program was never deleted, so it counts as already on this phone
  await page.getByText('Restored: 1 run', { exact: true }).waitFor()
  await page.getByText('Already on this phone: 1 program', { exact: true }).waitFor()
  check('restore brings the run back', true)
  await page.locator(RESTORE_INPUT).setInputFiles(backupPath)
  await page.getByText('Restored: nothing', { exact: true }).waitFor()
  await page.getByText('Already on this phone: 1 run, 1 program', { exact: true }).waitFor()
  check('restoring the same file again adds nothing', true)
  await page.locator('nav a', { hasText: 'History' }).click()
  await page.waitForSelector('.history .row')
  check('History lists the restored run', (await page.locator('.history .row').count()) === 1)

  // Trends (#239, #266): the cards of a run, and one that is off by default turned on and off
  await page.locator('nav a', { hasText: 'Trends' }).click()
  await page.waitForSelector('.trends .calendar')
  await page.waitForFunction(() => !/Loading|Working out/.test(document.querySelector('.trends').innerText))
  const trends = await page.locator('.trends').innerText()
  check('Trends counts the week of the run', trends.includes('1-week streak') && trends.includes('1 run'))
  check(
    'Trends shows running pace and longest run by default, not distance',
    trends.includes('Pace while running') && trends.includes('Longest unbroken run') && !trends.includes('Distance per'),
  )
  await page.getByRole('button', { name: 'Choose graphs' }).click()
  await page.getByRole('button', { name: 'Distance per week or month' }).click()
  const distance = page.locator('.trends .card', { hasText: 'Distance per week' })
  check('a graph can be turned on', (await distance.locator('.bar--picked').count()) === 1)
  check('no horizontal scroll on Trends', !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)))
  if (shots) await page.screenshot({ path: join(shots, 'trends.png') })
  await page.getByRole('button', { name: 'Distance per week or month' }).click()
  check('and off again', (await distance.count()) === 0)
  await page.getByRole('button', { name: 'Done', exact: true }).click()
  await page.locator('nav a', { hasText: 'History' }).click()
  await page.waitForSelector('.history .row')

  // Mark it as a test run (#249): out of History and the map until the filter includes it, then back to a real run
  const shot = async (name) => shots && (await page.screenshot({ path: join(shots, `${name}.png`) }))
  await page.locator('.history .row').click()
  await page.getByRole('button', { name: 'Test run', exact: true }).click()
  await page.locator('.title .test-tag').waitFor()
  await page.getByRole('button', { name: 'Test run', exact: true, pressed: true }).scrollIntoViewIfNeeded()
  await shot('test-run-summary')
  await page.getByRole('button', { name: '‹ Back' }).click()
  await page.getByText('Only test runs here').waitFor()
  check('History leaves out a test run', (await page.locator('.history .row').count()) === 0)
  check('totals leave out a test run', (await page.locator('.stats__detail').allInnerTexts()).every((t) => t.includes('0 runs')))
  await page.locator('.map-link').click()
  await page.locator('.nomatch', { hasText: 'Only test runs here' }).waitFor()
  check('the routes map leaves out a test run', (await page.locator('.count').innerText()).trim() === '0 runs')
  await page.getByRole('button', { name: '‹ Back' }).click()
  await page.locator('.history .tool').click()
  await shot('test-run-filter-closed')
  await page.locator('.tests-line').click()
  await page.locator('.option', { hasText: 'Include' }).click()
  await shot('test-run-filter-open')
  await page.locator('.sheet .btn--primary').click()
  check('the filter shows the test run again, marked in words', (await page.locator('.history .row .test-tag').innerText()) === 'Test run')
  await shot('test-run-history')
  await page.locator('.history .row').click()
  await page.getByRole('button', { name: 'Test run', exact: true }).click()
  await page.getByRole('button', { name: 'Test run', exact: true, pressed: false }).waitFor()
  await page.getByRole('button', { name: '‹ Back' }).click()
  await page.getByRole('button', { name: 'Remove filter Include test runs' }).click()
  check('an unmarked run is back in History', (await page.locator('.history .row').count()) === 1)

  // Run a session (#40): follow the program, start its next session, then see it ticked off
  await page.locator('nav a', { hasText: 'Run' }).click()
  await page.waitForSelector('main.run')
  check('Run screen points to Training while nothing is followed', (await page.locator('main.run').innerText()).includes('Follow a program in Training'))
  await page.locator('nav a', { hasText: 'Training' }).click()
  await page.waitForSelector(PROGRAM_ROW)
  await page.locator(PROGRAM_ROW).click()
  await page.getByRole('button', { name: 'Follow this program' }).click()
  await page.getByRole('button', { name: '✓ Following' }).waitFor()
  check('the next session is marked on the program', (await page.locator('.week').first().innerText()).includes('NEXT'))
  await page.locator('nav a', { hasText: 'Run' }).click()
  await page.waitForSelector('main.run .session-card')
  const card = await page.locator('.session-card').innerText()
  check('Run screen offers the next session', /next session · week 1/i.test(card) && card.includes('6×400 m'), card.replace(/\n+/g, ' '))
  check('Run screen with a session has no horizontal scroll at 360 px', !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)))
  if (shots) await page.screenshot({ path: join(shots, 'run-session.png') })
  // ⇄ on the card (#148): a full-height strip on the right edge that opens the session picker
  const strip = page.getByRole('button', { name: 'Choose another session' })
  const stripBox = await strip.boundingBox()
  const cardBox = await page.locator('.session-card').boundingBox()
  check(
    'the ⇄ strip is at least 44 px wide, full card height, on the right edge',
    stripBox !== null && cardBox !== null && stripBox.width >= 44 && Math.abs(stripBox.height - cardBox.height) < 1 && Math.abs(stripBox.x + stripBox.width - (cardBox.x + cardBox.width)) < 1,
    JSON.stringify({ stripBox, cardBox }),
  )
  // A long title ellipsizes next to the strip, which stays in view
  const title = page.locator('.session-card__title')
  const shortTitle = await title.innerText()
  await title.evaluate((el) => (el.textContent = '10× run 1:00 / walk 1:30, then 5 min cool-down walk'))
  const longStrip = await strip.boundingBox()
  check(
    'a long title ellipsizes next to the strip at 360 px',
    longStrip !== null && longStrip.x + longStrip.width <= 360 && (await title.evaluate((el) => el.scrollWidth > el.clientWidth && el.scrollHeight <= el.clientHeight)) && !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)),
    JSON.stringify(longStrip),
  )
  if (shots) await page.screenshot({ path: join(shots, 'run-session-long-title.png') })
  await title.evaluate((el, text) => (el.textContent = text), shortTitle)
  await strip.click()
  await page.getByRole('dialog', { name: 'Choose a session' }).waitFor()
  const picker = await page.locator('.choices').innerText()
  check('the picker lists the followed program, its next session marked', picker.includes('6×400 m') && picker.includes('Next'), picker.replace(/\n+/g, ' '))
  if (shots) await page.screenshot({ path: join(shots, 'session-picker.png') })
  await page.getByRole('button', { name: 'Cancel' }).click()
  check('Cancel closes the picker and keeps the card', (await page.getByRole('dialog').count()) === 0 && /next session · week 1/i.test(await page.locator('.session-card').innerText()))
  await page.getByRole('button', { name: 'Start session' }).click()
  await page.waitForSelector('main.run[data-status="running"]')
  // The step panel (#101): warm-up 0:05, then 2× (cool-down 5:00, run without a target)
  await page.locator('.step-panel').waitFor()
  const panel = () => page.locator('.step-panel').innerText()
  const first = await panel()
  check('a session run shows its first step', /warm-up/i.test(first) && first.includes('1 / 5') && first.includes('Next: Cool-down 5:00 · rep 1/2'), first.replace(/\n+/g, ' '))
  check('Run screen with a step panel has no horizontal scroll at 360 px', !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)))
  await page.waitForFunction(() => document.querySelector('.step-panel')?.textContent?.includes('2 / 5'), null, { timeout: 10_000 })
  const second = await panel()
  check('the step moves on from the run clock', /cool-down · rep 1\/2/i.test(second) && /(5:00|4:5\d) LEFT/i.test(second.replace(/\n+/g, ' ')), second.replace(/\n+/g, ' '))
  // The tallest layout must keep Pause in view on a short phone
  await page.setViewportSize({ width: 360, height: 640 })
  const pause = await page.getByRole('button', { name: 'Pause' }).boundingBox()
  check('Pause stays in view at 360×640 with the step panel', pause !== null && pause.y + pause.height <= 640, JSON.stringify(pause))
  if (shots) await page.screenshot({ path: join(shots, 'run-step-panel.png') })
  await page.setViewportSize({ width: 360, height: 740 })
  await page.getByRole('button', { name: 'Pause' }).click()
  await page.getByRole('button', { name: 'Stop' }).click()
  await page.waitForSelector('main.summary .stats')
  await page.locator('nav a', { hasText: 'Training' }).click()
  await page.waitForSelector(PROGRAM_ROW)
  await page.locator(PROGRAM_ROW).click()
  await page.locator('.row--done').first().waitFor()
  check('the finished session is ticked off', (await page.locator('.row--done').count()) === 1)
  await page.locator('nav a', { hasText: 'Run' }).click()
  await page.waitForSelector('main.run .session-card')
  check('with every session done the Run screen says so', (await page.locator('.session-card').innerText()).includes('All sessions done'))
  check('and offers a plain Start', await page.getByRole('button', { name: 'Start', exact: true }).isVisible())

  // GPX import (#228): a zip of an export (its CSV ignored) and a loose GPX file; again adds nothing
  const exportZip = Buffer.from(
    zipSync({
      'export/runs/2020-04-15.gpx': strToU8(sampleGpx('2020-04-15T09:56:51Z', 'Old run one')),
      'export/runs/cardioActivities.csv': strToU8('Activity Id,Date\n'),
    }),
  )
  const importFiles = [
    { name: 'export.zip', mimeType: 'application/zip', buffer: exportZip },
    { name: '2020-05-04.gpx', mimeType: 'application/octet-stream', buffer: Buffer.from(sampleGpx('2020-05-04T11:51:54Z', 'Old run two')) },
  ]
  await page.locator('nav a', { hasText: 'Settings' }).click()
  await page.waitForSelector('.settings')
  await page.locator(IMPORT_INPUT).setInputFiles(importFiles)
  await page.getByText('Imported 2 runs', { exact: true }).waitFor()
  check('GPX import takes the zip and the loose file', true)
  await page.locator(IMPORT_INPUT).setInputFiles(importFiles)
  await page.getByText('Imported 0 runs, 2 already on this phone', { exact: true }).waitFor()
  check('importing the same files again adds nothing', true)
  await page.locator('nav a', { hasText: 'History' }).click()
  await page.waitForSelector('.history .row')
  // The 2020 runs fall outside the default period (#229): show all time to reach them
  const allTime = page.getByRole('region', { name: 'Period' }).getByRole('button', { name: 'All', exact: true })
  check('History offers All once imported runs reach back past the default period', await allTime.isVisible())
  await allTime.click()
  const imported = page.locator('.history .row', { hasText: 'Old run one' })
  check('History tags an imported run', (await imported.innerText()).includes('Imported'), (await imported.innerText()).replace(/\n+/g, ' '))

  // The program and session type filter (#248), shared with the heatmap and cleared by another tab
  const rows = page.locator('.history .row')
  const allRows = await rows.count()
  await page.locator('.history .tool').click()
  await page.locator('.option', { hasText: 'No program' }).click()
  await page.locator('.sheet .btn--primary').click()
  const filteredRows = await rows.count()
  check('the filter shows a chip', (await page.locator('.history .chip').allInnerTexts()).join().trim() === 'No program')
  const boxes = [await page.locator('.history .tool').boundingBox(), await page.locator('.history .map-link').boundingBox()]
  check('Filter and map buttons share a row at 360 px', boxes[0].y === boxes[1].y && Math.abs(boxes[0].width - boxes[1].width) < 1 && boxes[1].x + boxes[1].width <= 360, JSON.stringify(boxes))
  if (shots) await page.screenshot({ path: join(shots, 'history-filter.png') })
  // A short window, so this short list scrolls past the point where the period and chips stick
  await page.setViewportSize({ width: 360, height: 420 })
  const scrolled = await page.locator('.history').evaluate((el) => (el.scrollTo(0, el.scrollHeight), el.scrollTop))
  const stuck = { period: (await page.locator('.history .period').boundingBox()).y, chips: (await page.locator('.history .chips').boundingBox()).y }
  check('the period and the chips stay in view while the list scrolls', scrolled > 150 && stuck.period === 0 && stuck.chips === 100, JSON.stringify({ scrolled, ...stuck }))
  await page.setViewportSize({ width: 360, height: 740 })
  await imported.click()
  await page.waitForSelector('main.summary .stats')
  await page.goBack()
  await page.waitForSelector('.history .row')
  check('the filter is still on after opening a run', (await page.locator('.history .chip').count()) === 1 && (await rows.count()) === filteredRows)
  await page.locator('.history .map-link').click()
  await page.waitForSelector('.heatmap .chip')
  check('the heatmap has the same filter', (await page.locator('.heatmap .chip').innerText()).trim() === 'No program')
  await page.goBack()
  await page.waitForSelector('.history .row')
  await page.locator('nav a', { hasText: 'Training' }).click()
  await page.waitForSelector('main.page')
  await page.locator('nav a', { hasText: 'History' }).click()
  await page.waitForSelector('.history .row')
  check('another tab clears the filter', (await page.locator('.history .chip').count()) === 0 && (await rows.count()) === allRows)

  await imported.click()
  await page.waitForSelector('main.summary .stats')
  check('the run summary tags an imported run', (await page.locator('.title__when').innerText()).includes('Imported'))
  if (shots) await page.screenshot({ path: join(shots, 'imported-run.png') })

  check('MapTiler requests succeed', mapTilerFailures.length === 0, [...new Set(mapTilerFailures)].join(' | '))
  check('no console or page errors',errors.length === 0, errors.join(' | '))
} finally {
  await browser.close()
  await server.close()
}

console.log(failures.length === 0 ? '\nAll browser checks passed' : `\n${failures.length} failed: ${failures.join('; ')}`)
process.exit(failures.length === 0 ? 0 : 1)

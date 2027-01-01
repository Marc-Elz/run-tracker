# Run Tracker

[![CI](https://github.com/Marc-Elz/run-tracker/actions/workflows/ci.yml/badge.svg)](https://github.com/Marc-Elz/run-tracker/actions/workflows/ci.yml)

Run-tracking Android app built with Vue 3 + Capacitor. See [context.md](context.md) for goals and decisions.

**[Try the live demo](https://marc-elz.github.io/run-tracker/)**: the app in a browser, with sample runs, a sample training program and simulated GPS. A reload starts over. See [How the demo differs](#how-the-demo-differs) for what only the phone can do.

**[Install on an Android phone](#install-on-an-android-phone)** from [Releases](https://github.com/Marc-Elz/run-tracker/releases) (an early alpha, v0.x).

## Install on an Android phone

Releases are APK files on [GitHub Releases](https://github.com/Marc-Elz/run-tracker/releases), not in the Play Store. Version 0.x is an early alpha. Needs Android 7 or newer.

1. On the phone, open [Releases](https://github.com/Marc-Elz/run-tracker/releases), and under the newest version (at the top) download `run-tracker-<version>.apk`.
2. Open the download (from the browser, or My Files → Downloads). If Android blocks the install, allow **Install unknown apps** for the app you opened the file from (it usually offers a **Settings** button; otherwise Settings → Apps → that app → Install unknown apps), go back and tap **Install**. Play Protect may scan the app first; this normally takes under a minute. If it seems stuck, cancel, check that Install unknown apps is allowed for the app you opened the file from, and tap the download again. If Play Protect warns about an unknown app, choose to install anyway.
3. Open Run Tracker and allow location and notifications when it asks.
4. **Battery:** Settings → Apps → Run Tracker → Battery → **Unrestricted**. Otherwise the phone can stop the app during a run.
5. **Map:** the release has no map key. Get a free key at [MapTiler](https://cloud.maptiler.com/account/keys/) (or use one you were given) and paste it in the app under Settings → Map key. Without a key, runs show on a plain background.

**Your runs and training programs stay on your phone.** No account, nothing is uploaded. Only the map images come from MapTiler, which sees which areas you view. Make a backup now and then with Settings → Backup → **Save to Downloads** (Android 10 and newer; **Share…** on older phones). Uninstalling the app deletes its runs, so back up first.

**Updates:** install the newer APK over the old one; your runs stay. That works only for releases from this page. If you built the app yourself (`npm run android:run`), it is signed with a different key: back up, uninstall it, install the release, then restore the backup in Settings.

## How the demo differs

The demo is the same code as the phone app, built for the browser. It differs only where the code checks whether it runs inside the Android app (`Capacitor.isNativePlatform()`), and in a few additions behind a demo-only build flag (`VITE_DEMO`).

**Simulated**
- **GPS:** a simulated runner circles a ~170 m loop in central Amsterdam at 5:30 min/km, one fix per second (`src/lib/simulateGps.ts`). There's no permission prompt and no real GPS noise or gaps. After a few minutes in a hidden tab, browsers slow its timers, so the simulated run falls behind; the phone keeps tracking in the background.
- **Storage:** runs and training programs are kept in memory instead of SQLite, and start from 12 sample runs and a "5K builder" program each time the page loads (`src/demo/`). Settings (spoken cues, followed program, step announcements) are in the browser's storage and survive a reload.
- **Map:** a keyless OpenStreetMap map (via [Protomaps](https://protomaps.com)) covering only Utrecht and the Amsterdam loop, instead of MapTiler, which needs an API key.

**Replaced by the browser's version**
- **Spoken cues:** the browser's speech voice instead of the phone's text-to-speech; on some desktops there is none. Other audio isn't lowered while it speaks.
- **Vibration:** the browser's vibration API. Desktops ignore it; Chrome on Android vibrates.
- **GPX export and backups:** a file download instead of Android's share sheet.
- **Back:** the browser's back button follows the page history; the Android back-button handling is off.

**Not in the demo**
- Keeping the screen awake and the app alive during a run.
- The battery-optimisation request, the notification permission and the ongoing notification during a run.
- Settings' tracking checks (location, notifications, battery), which only show on the phone.
- Refreshing when the app returns to the foreground, and recovering a run after the app was killed.

**Demo-only additions:** a banner saying GPS is simulated, the sample data, and on wide screens a phone-width column.

**How it's built:** every push to `main` that passes CI publishes it to GitHub Pages (`.github/workflows/ci.yml`). The sample data is `src/demo/demo-backup.json`, made with `node scripts/make-test-backup.mjs src/demo/demo-backup.json 12 400 --demo`. The map comes from the separate [run-tracker-demo-map](https://github.com/Marc-Elz/run-tracker-demo-map) repo, made with `node scripts/make-demo-map.mjs <clone of run-tracker-demo-map>`. That repo holds the map data under its own licences (ODbL, OFL), so none of it is in this repo.

## Status

Restarted in October 2026 as a portfolio project, with the longer-term goal of becoming an app I would actually use for my own runs. It is built with Claude Code as an agentic workflow (issues, plans and pull requests; see `CLAUDE.md` and `.claude/`).

- **Works today:** record a run with GPS in the background, auto-pause, run history with maps and a route heatmap, GPX export, a compact CSV or JSON summary of runs, backups, training programs with sessions and steps, and spoken cues and pace coaching during a run.
- **Releases:** v0.x alphas on [GitHub Releases](https://github.com/Marc-Elz/run-tracker/releases) for a few people. A Play Store listing would probably wait for a 1.0.
- **Later:** Strava upload, street coverage and route suggestions backed by a home server, and other activities next to running.

The roadmap lives in the [milestones](https://github.com/Marc-Elz/run-tracker/milestones).

## Prerequisites (Windows and Linux)
- Node.js 20+ and npm
- Android Studio (includes the Android SDK and a JDK)
- USB debugging enabled on the phone (Settings > Developer options), `adb` on your PATH

## New PC? Check your setup
```sh
git clone https://github.com/Marc-Elz/run-tracker.git && cd run-tracker
nvm use          # Node version from .nvmrc
npm install
npm run doctor   # checks Node, git, gh, Docker, Android SDK/Java/adb and a connected phone, with fix hints
```
With Claude Code in this repo, say "set up this PC" and the `startup-runtracker` project skill (`.claude/skills/startup-runtracker`) does this for you. It also helps you pick up open work and wrap up when switching PCs.

## Develop
```sh
npm install
npm run dev            # web dev server in the browser
npm run type-check
npm run lint
npm run test:unit
```

## Architecture
A Vue 3 single-page app (TypeScript, Vite) running inside a Capacitor WebView on Android. The same code also runs in a desktop browser, with a GPS simulator, so most work does not need the phone.

```
src/
  views/        screens: Run, Run summary, History, Trends, Settings
  components/   TabBar, RouteMap (MapLibre), ConfirmDialog
  stores/run.ts Pinia store: the run state machine (idle, running, paused, finished)
  composables/  small Vue hooks around app events (resume, back button, keep-awake)
  lib/          logic with no Vue in it
    geo, runStats, runSummary, gpx, format   pure functions: distance, filtering, pace, GPX
    gps, runPower, shareRun, trackingStatus  wrappers around native plugins, with a browser fallback
    mapStyle                                 the one place that names the map tile provider
    db/                                      RunRepository interface, SQLite and in-memory implementations, migrations
android/        the Capacitor Android project, plus RunPowerPlugin.java (foreground notification, battery exemption)
```

How a run flows:
1. `gps.ts` receives location fixes from the background-geolocation plugin, which runs in an Android foreground service so tracking continues with the screen off.
2. The run store writes every raw fix to SQLite as it arrives (through the `RunRepository` interface), so a killed app can recover the run on the next launch.
3. Distance, pace and the exported GPX are computed from the stored raw fixes by the same pure functions in `runStats.ts` (accuracy cutoff, jump and jitter filtering). The raw data is never altered, so the filtering rules can change later without losing data.
4. The finished run is shown on a map (`runSummary.ts` builds the route lines, `RouteMap.vue` draws them) and exported as GPX through the Android share sheet.

Design choices worth knowing:
- Logic lives in pure functions and thin native wrappers, so it can be unit-tested without a phone.
- Native plugins sit behind small TypeScript modules with a browser fallback. The app runs in a browser and the tests mock the plugins.
- The database sits behind a repository interface (SQLite on the phone, in memory in the browser and in tests). Runs get UUIDs on the phone and timestamps are UTC epoch milliseconds, so a later sync to a server needs no changes to the data.
- The map provider is isolated in `src/lib/mapStyle.ts` so it can be swapped.

Decisions and their reasons are kept in [context.md](context.md) and in the `decision` issues on GitHub.

## Testing
```sh
npm run type-check   # vue-tsc, strict TypeScript
npm run lint         # oxlint and ESLint
npm run test:unit    # Vitest
npm run test:browser # Playwright smoke test of the browser flows, run on demand
```
- **Unit tests (Vitest)** cover the run maths, GPX output, the database layer (migrations, repository), the store, the views and the native wrappers with the plugins mocked. They live next to the code in `__tests__` folders and run in a few seconds.
- **Browser smoke test (Playwright)** walks through the tabs, a simulated run, the GPX download and Settings. It is not part of the pre-PR checks, to keep them fast.
- **On-device checks** cover what only the real phone can show: background GPS with the screen off, the foreground notification, permission prompts and battery optimisation. Each issue lists these as separate acceptance criteria and a box is only ticked after the check was done, saying which one (unit test, browser or device).
- There is no CI. A hook in `.claude/hooks` runs type-check, lint and the unit tests before a pull request is opened.

## How the work is organised
Every piece of work is a GitHub issue with acceptance criteria, each marked with how it is verified. Bigger features get a plan comment on the issue before any code. Each issue has its own branch and a pull request that says what was and was not tried on a device. Choices that need a decision are `decision` issues and are recorded with their reasons once made. Issues are grouped into milestones, one per phase.

## Run on a device
```sh
npm run android:run    # build web app, sync to Android, install and launch on a connected device
npm run android:open   # or open the project in Android Studio
```

`npm run phone:status` shows which commit each copy of the app on the phone was built from and whether it differs from `main`. Settings shows the same commit at the bottom.

Run `npm run android:sync` after changing web code or installing Capacitor plugins.

## Build a release

Releases are built locally on a PC that has the release key; CI never sees it (#180).

1. **Once per PC:** copy `run-tracker-release.jks` from the password manager to `~/.android/` (next to `debug.keystore`, not into the repo). Copy `android/keystore.properties.example` to `android/keystore.properties` (gitignored) and fill in the passwords. `npm run doctor` then shows the key's fingerprint under "Release keystore": it must be the same on every PC. If the key is lost, no update can install over an installed release again.
2. Set the new version in `package.json` (`npm version <x.y.z> --no-git-tag-version`). Android's `versionCode` is worked out from it (major × 10000 + minor × 100 + patch) and must go up with every release.
3. `npm run android:release`. It type-checks, builds the web app without a map key (`.env.release`), stops if a key ends up in the build anyway, then writes the signed `release/run-tracker-<version>.apk` and prints its certificate fingerprint.
4. Publish from `main`: `gh release create v<version> --prerelease --target main release/run-tracker-<version>.apk --notes-file <notes>` (drop `--prerelease` from 1.0 on).

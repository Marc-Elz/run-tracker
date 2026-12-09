# Run Tracker

Run-tracking Android app (Samsung phone): Vue 3 + TypeScript + Vite wrapped in Capacitor. Solo project, developed on several PCs (Windows 11 and Linux, Docker Desktop on all).

Personal-use app and portfolio project (source shared with employers): the issue/plan/PR/test trail and tracked decisions are part of the deliverable, and I must be able to explain all the code. See "Purpose" in `context.md`.

Background, decisions and open questions: `context.md` (read it when a task needs the why, not every time). Work items: GitHub Issues and milestones, not a file. Priority lives only in the Priority field of the repo's GitHub Project board (`gh project item-list 3 --owner Marc-Elz`, #155): P0 = being worked on now or blocks the current goal, P1 = next, P2 = later, empty = parked (Strava). No priority labels.

## Rules
- Every issue gets its own branch and PR. Leave PRs open for me to merge; never push to `main` directly.
- Issues, branches, PRs, labels, checkboxes, findings and recording decisions follow the `issue-pr-workflow` skill: load it before starting an issue, opening or updating a PR, acting on a device result or a merge, or recording a decision.
- Releases are my decision: never run `npm run android:release` or `gh release create`. I build and publish releases myself.
- If a choice is mine to make (it changes scope, cost, security or what I'd have to explain), stop and ask me with a recommendation; don't decide it silently.
- Project facts for `plan-feature`, `wireframe`, `fix-bug` and `plan-reviewer` are in `.claude/skill-settings.md`.

## Commands
- Checks: a hook runs type-check, lint, the Prettier check and the unit tests before `gh pr create` and blocks the PR on failure; CI repeats them plus the build (#158). `npm run format` fixes formatting.
- `npm run test:browser` Playwright smoke test of the browser-only flows (tabs, simulated run, GPX download, Settings). Not part of the pre-PR checks and not run by default: use it only when a change touches those flows, or to tick a browser-only checkbox. Needs `npx playwright install chromium` once per PC. Don't reach for Playwright otherwise; unit tests and the checks above come first.
- `npm run android:run` build, sync and launch on a connected phone (`android:sync`, `android:open` also exist)
- `npm run android:run:dev` same, but installs the dev copy ("Run Tracker DEV", `com.runtracker.app.dev`) next to the normal app, with its own empty database (#184). Use it for PR builds so the copy being tested stays on the phone. In Android Studio pick the `liveDebug`, `devDebug` or `featDebug` build variant.
- `npm run android:run:feat` same, for a third copy ("Run Tracker FEAT", `com.runtracker.app.feat`, violet icon) with its own database (#212). Use it instead of DEV for a branch that changes the database schema, or isn't ready for the DEV mix: once a newer schema has run, an older build can't open that database, so testing a migration in DEV would mean wiping DEV's data. Don't record in two copies at once.
- `npm run android:release` builds the signed release APK (`release/run-tracker-<version>.apk`, no map key) on a PC with the release key; steps in README "Build a release" (#180). Only I run it (see Rules).
- `npm run doctor` checks this PC (Node, git, gh, Android SDK/Java/adb, phone, Docker)
- New or unfamiliar PC: use the `startup-runtracker` skill

## Conventions
- Cross-platform: Windows and Linux. npm scripts, forward slashes, LF line endings (`.gitattributes`). No Windows-only scripts.
- Metric units (km, min/km).
- Native behaviour (background GPS, keep-awake, battery optimisation) can only be verified on the real phone. Say plainly in the PR when something was not tried on a device.
- Map tiles need a MapTiler key: copy `.env.example` to `.env.local` (gitignored) on each PC and add a free key. Without it the run map shows the route on a plain background. The key is bundled into the app, so it is not a secret; the provider lives only in `src/lib/mapStyle.ts`.
- All PCs that install to the phone must use the same debug keystore (`~/.android/debug.keystore`, kept out of the repo, copied by hand; `npm run doctor` shows its SHA256). A different key forces an uninstall, which deletes the saved runs. Never accept an uninstall without exporting first (#76).
- Release key: `~/.android/run-tracker-release.jks` plus the gitignored `android/keystore.properties`, copied by hand to PCs that build releases, backup in my password manager. Every release must use it, or installed releases can't update. The version lives only in `package.json`; `versionCode` is derived from it.
- Every git worktree needs its own `npm install` (and its own `.env.local`). Without a `node_modules` of its own it resolves packages from the parent repo, and the Vite dev server then refuses to serve MapLibre's worker file, so the map throws `e.endsWith is not a function` (#90).
- The Strava client secret handling is an open decision (#12).
- App id is `com.runtracker.app`; keep personal names out of the repo.

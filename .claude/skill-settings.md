# Skill settings

Project facts read by the `plan-feature`, `wireframe` and `fix-bug` skills and the `plan-reviewer` agent (copied from the coding-harness repo; improve them there).

- Keep the skills, hooks and agents aimed at run-tracker development and token-lean: project facts go in this file, not in the skill files; short skill descriptions; small changes get no plan; reviewer agents only where a skill says; rules that must always run go in a hook, not a skill.
- Tracker: GitHub Issues, `gh issue view <n> --comments`.
- Plans, wireframes and bug write-ups go in a comment on the issue (`gh issue comment <n> --body-file <file>`), not in committed files. Draft the file in the scratchpad.
- Default branch `main`; branch naming and PRs as in the `issue-pr-workflow` skill.
- Checks: `npm run type-check`, `npm run lint`, `npm run format:check`, `npx vitest run`. A hook runs them before `gh pr create` and blocks the PR on failure.
- Device-only: background GPS, keep-awake, permission prompts, battery optimisation, anything under `android/`. In the browser (`npm run dev`), approximate GPS with `src/lib/simulateGps.ts`; on the phone, read `adb logcat`.
- Planning hazards: Android permissions and manifest changes; Samsung battery optimisation killing the app mid-run (no lost run data); foreground-service notification; GPS noise, gaps and accuracy; no network while running; storage migrations once SQLite lands (#5); secrets (#12).
- UI target: Android phone, portrait, 360–412 px wide, dark mode. Run screens must be readable at a glance while running: large numbers, one-thumb reach, big touch targets, high contrast in sunlight.
- Reviewer: spawn `plan-reviewer` only for large issues, e.g. background GPS (#3), SQLite (#5), Strava OAuth (#298), street coverage (#28).

---
name: issue-pr-workflow
description: Run Tracker rules for issues, branches, PRs, labels, checkboxes, findings and decisions. Use before starting an issue, opening or updating a PR, handing a PR over for testing, acting on a device result or a merge, filing a follow-up, or when a choice with lasting effect is made.
---

# Issues, PRs and decisions

## Branches and PRs
- Every issue gets its own branch (`feat/<n>-slug`, `task/<n>-slug`, `docs/slug`) and a PR with `Closes #<n>`. Use `Refs #<n>` when the issue must stay open until something is verified. Templates are in `.github/`.
- Leave PRs open for me to merge. Squash merge is the default.
- Prefer not to stack PRs. If one issue needs another's code, base it on that branch, say so in the PR, and expect to merge `main` into it after the first PR is squash-merged.
- When a PR that changes the app is ready for review, put the main checkout (not a worktree) on a detached HEAD at the PR's latest pushed commit (`git fetch origin`, `git checkout --detach origin/<branch>`), so I can `npm run` there with my `.env.local`. Say if `package.json` changed (`npm install` needed). If the main checkout has local changes or is on another branch, don't touch it: give me those commands instead, plus `git checkout main` to go back. A worktree-isolated session leaves its worktree (keep) after pushing to do this.

## Findings
For each thing found while working on a PR that changes the code (from my manual testing, or noticed by Claude: a failing check, a bug in nearby code, a follow-up the PR leaves):
- Within the PR's scope: fix it on the PR and post one short PR comment, **Found** (what, and how: device, `adb logcat`, browser) and **Outcome** (fixed in `<sha>`).
- Not within scope: file an issue in the same turn that names the PR or issue it came from in its first lines; GitHub links it on that PR's timeline, so no PR comment is needed.

Never leave a finding unfixed and unfiled. If the plan changed, add a one-line deviation to the plan comment on the issue. Skip small tweaks and wording changes. Lasting decisions still go to `context.md` (see Decisions); no separate decisions or implementation file. `context.md` holds no progress status (what is done or next): that lives in milestones and issues.

## Checkboxes
When I report a device result or a PR is merged, update the issue's boxes and the PR's Testing lines in the same turn. Acceptance criteria and their boxes live only in the issue; the plan and the PR point to them. Tick only what was actually verified (a unit test, Playwright or a device run, say which), and leave a short "To call this done" note on the issue for anything still open.

## Labels
- Type: `feature`, `task`, `bug`. Areas: `tracking` (GPS recording, run data, history), `training` (programs, sessions, steps, exercise plans), `audio` (spoken cues, voices, music ducking), `strava`, `maps`, `infra`, more than one when an issue spans them. `usability` marks a change that makes the app easier to use, next to its area.
- `decision` means a choice is needed before work can start. Don't start an issue that depends on an undecided `decision` issue.
- `blocked` means the work is decided but waits on another open issue, named in the issue's "Depends on" list; don't start it. When an issue is merged and closed, in the same turn remove `blocked` from every issue that depended on it and had no other open blocker.
- `dev-build` (on PRs) marks the PRs merged into the DEV build currently on the phone for device testing; remove it when the PR is merged or the DEV build is replaced.
- An issue stays open only for work still to do: move deferred pieces to the issue that will really do them instead of leaving the original open.

## Decisions
Record decisions as they happen. When a choice with lasting effect is made (a library, a data format, a trade-off between options), in the same turn: add **Decision / Why / Alternatives rejected** as a comment on the `decision` issue and close it (use the Decision template; open one if none exists and the choice affects more than one issue), then add one line with the issue number to `context.md` under Decisions. Small choices local to one issue go in that plan instead ("Check these" or "Small decisions").

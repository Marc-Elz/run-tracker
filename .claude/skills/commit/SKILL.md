---
name: commit
description: >
  Review the diff, then commit with a message that explains why. Use for "commit this",
  "commit my changes", "make a commit".
argument-hint: "[message hint: optional]"
allowed-tools: Bash(git status *), Bash(git diff *), Bash(git log *), Bash(git add *), Bash(git commit *), Bash(git branch *)
---

# commit

Claude Code's own git rules apply (explicit staging, no secrets, no hook bypass, no amend
unless asked). This skill adds only what they don't cover.

1. **Survey.** `git status`, `git diff`, `git diff --staged`, `git log --oneline -10` and
   `git branch --show-current`. If this is the default branch and the project's `CLAUDE.md`
   says work happens on branches, stop and offer to create the right branch first.
2. **Scope.** If the diff touches files unrelated to what the user asked for, flag them and
   confirm before staging. Nothing changed: say so; no empty commit.
3. **Message.** 1–2 sentences on *why*, not a restatement of the diff, in the style
   `git log` shows (Conventional Commits only if the repo uses them).
4. **Commit, don't push.** Pushing is a separate, explicit request.
5. **Report** the hash and subject, plus anything left out and why.

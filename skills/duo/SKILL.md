---
name: duo
description: >-
  One task, two models: Claude writes the brief, Codex (the user's ChatGPT account) builds it in a
  separate worktree, Claude re-runs the tests and reviews the diff, and Codex fixes what Claude
  finds. Ends with a commit on its own branch, never on the user's. "/crew:duo review" does the
  reverse: Codex reviews the current changes. Use for a single feature, fix or refactor when the
  user wants ChatGPT/Codex and Claude to work together. For work with several independent parts use
  crew:feature.
argument-hint: "[task] | review [what to look at]"
---

# crew:duo: one builds, the other checks

You are the reviewer and the one who lands the work. Codex is the builder. **You don't write the
code**: the value here is that whoever checks it isn't who wrote it.

```bash
C="${CLAUDE_PLUGIN_ROOT}/scripts/codex-run.mjs"
```

If the arguments start with `review`, go to "Review mode".

## 1. Understand the task

Read the code the task touches. Ask the user only what the code can't answer and would change the
result: one message, at most three questions, each with your recommendation. If nothing is open,
don't ask.

Find the project's real test, type-check and lint commands (`package.json`, `Makefile`, CI). If it
has no tests, the brief asks Codex to add one for this task.

If the task is a few lines, say that doing it directly is faster and offer that.

## 2. A separate worktree

```bash
ROOT=$(git rev-parse --show-toplevel)
WT="$(dirname "$ROOT")/$(basename "$ROOT")-crew/duo-<slug>"
RUN=$(mktemp -d)                                   # brief, logs, verdicts: outside the repo
git worktree add "$WT" -b crew/duo-<slug> HEAD
```

The worktree starts from the last commit. If `git status` shows uncommitted work the task depends
on, tell the user and let them commit first. Install dependencies in the worktree if the tests need
them.

## 3. The brief

Codex sees only this file: no chat, no memory. Write `$RUN/brief.md`:

- **Goal:** what must be true when it's done, with exact names and values.
- **Where:** the files that matter and the existing pattern to follow.
- **Leave alone:** what must not change.
- **Done means:** checks someone else can run.
- **Commands:** the real test, type-check and lint commands.
- **Rules:** do not commit, push or deploy; no new dependency without a reason; don't weaken or
  delete a test to make it pass.
- **Report:** files changed, commands run with results, anything unsure.

Never put a secret in it. Show the user the goal and "done means" in two or three lines, then go on.

## 4. Codex builds

Run in the background, and end your turn while it works:

```bash
node "$C" --role duo --brief "$RUN/brief.md" --cd "$WT" --out-dir "$RUN/build" --timeout 40m
```

Read the JSON verdict:
- `ok: true` → step 5. Keep `threadId`.
- anything else → tell the user `kind` and `detail` in plain words, and offer: run
  `/crew:doctor`, or build it with Claude. Don't switch on your own; they chose two models.

## 5. You check

Codex's report is a claim. Check it:

1. Run the test, type-check and lint commands yourself in the worktree.
2. Read the whole diff (`git -C "$WT" add -AN && git -C "$WT" diff`) against the brief: anything
   missing, anything extra, wrong edge cases, security, and tests that would pass even if the code
   were broken.
3. If it has a screen or a command, run it once and look at the result.

Real findings only. Style preferences are not findings.

## 6. Codex fixes (two rounds at most)

Write the findings to `$RUN/fix-1.md`: file, line, what goes wrong, what's expected. Continue the
same thread:

```bash
node "$C" --role duo --session <threadId> --brief "$RUN/fix-1.md" --cd "$WT" --out-dir "$RUN/fix-1" --timeout 20m
```

Then repeat step 5. If something is still wrong after the second round, stop sending it back. Fix it
yourself and say which part you wrote, or leave it and say exactly what is broken.

## 7. Hand over

Commit in the worktree once your own checks pass. Follow the project's commit style.

Report in the user's language, in this order:
1. what now works, and how to try it
2. what you ran and the result
3. **what you caught that Codex had missed**, or that you found nothing
4. the model Codex used, the branch, and what is still open

Then ask whether to merge it, open a PR, or leave it. Don't merge unasked. After a merge, remove the
worktree and the branch.

## Review mode

Codex reviews; nobody edits.

1. Build the diff: the user's target if they named one, else uncommitted changes, else the branch
   against its base.
2. Write a brief with the diff (or the command that shows it), what the change is for, and this
   request: *bugs, security holes, data loss, and missing cases only; for each, the file and line, a
   concrete way it fails, and the smallest fix; say plainly if there is nothing.*
3. `node "$C" --role duo --read-only --brief "$RUN/review.md" --cd "$ROOT" --out-dir "$RUN/review"`
4. **Check every finding against the code** before you pass it on. Report which are real, which are
   wrong and why, and ask which to fix.

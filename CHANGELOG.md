# Changelog

## 0.7.0

- **`/crew:duo`**: one task, built by Codex in its own worktree and checked by Claude, with at most
  two fix rounds. `/crew:duo review` has Codex review the current changes.
- **`/crew:doctor`**: checks Node, git, Codex, the login and the models, and names the fix.
- **Works on any ChatGPT plan, including free.** A role lists models in order of preference and crew
  uses the first one the account accepts. A single name in an existing config still works.
- **Runs the newest Codex on the machine.** An old CLI first on PATH was refused models that the same
  account could use, which looked like a plan problem.
- A Codex failure is no longer reported as a missing model because of a metadata warning, and its
  detail is the sentence Codex wrote rather than a slice of JSON.
- On Windows, a `codex.cmd` committed to a repository can no longer run in place of Codex.
- A run pauses after 8 hours (`keepGoing.maxHours`) until you resume it, and `/crew:feature` states
  the expected cost before it asks for the go.
- The probe asks each model once, side by side.
- A test suite, run on Linux, macOS and Windows. An Arabic README.

## 0.6.1 and earlier

See the [commit history](https://github.com/AhmedTmorgan/crew/commits/main).

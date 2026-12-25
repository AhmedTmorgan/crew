---
name: doctor
description: >-
  Check that this machine can run crew and say what to fix: Node, git, every Codex CLI install and
  which one is used, the ChatGPT login, and which Codex model each role gets on this account. Use
  after installing crew, when a Codex dispatch fails, or when the user asks "is crew ready?".
---

# crew:doctor

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/doctor.mjs"
```

It takes under a minute and changes nothing.

1. Give the user the verdict in one line, in their language: ready for `/crew:duo` or not, and which
   model Codex will use.
2. For each `FAIL` or `warn`, give the command on its `→` line. Ask before running an install.
   `codex login` and `gh auth login` open a browser and belong to the user.
3. A role on "Claude" is not a problem. That ChatGPT plan has no model strong enough for the role,
   so Claude does it. Say so once.
4. If the user changed plan or updated Codex, run
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/codex-run.mjs" --clear-limits`, then the doctor again.

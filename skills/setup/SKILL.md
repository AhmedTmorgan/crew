---
name: setup
description: >-
  Prepare a project for crew, once per repository: detect its real test/lint/typecheck/build,
  migration, and deploy commands, write .crew/config.json, create the BUGS.md problem journal, add
  the .gitignore and .gitattributes lines, add a short crew section to CLAUDE.md, and check the
  tools (codex, gh, node). Use when crew:feature finds no .crew/config.json, or when the user says
  "set up crew here" / "جهّز المشروع".
---

# crew:setup

Do each step, and show the user the resulting config before writing it.

## 1. Tools

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/doctor.mjs"
```

**Code intelligence is a token lever, so check it here.** Crew's implementers are told to find code
with the `LSP` tool instead of reading whole files, which needs a language server for this project's
language:

- TypeScript/JavaScript → the `typescript-lsp` plugin (`/plugin install typescript-lsp@claude-plugins-official`)
  plus `npm i -g typescript-language-server typescript`. Python → `pyright-lsp`, Go → `gopls-lsp`,
  Rust → `rust-analyzer-lsp`, and so on.
- The server starts in the workspace, so the project's own toolchain must be installed there
  (for TypeScript: `node_modules/typescript` in each worktree, which the install command provides).
- Verify it: an `LSP` `documentSymbol` call on a real source file should return symbols, not an
  error. If it errors, tell the user which plugin or package is missing — don't leave the agents
  guessing and reading whole files.

- If Codex is missing or reports `outdated_cli`, tell the user the exact fix
  (`npm i -g @openai/codex@latest`) and ask before running it.
- If `gh` is not authenticated, the user must run `gh auth login` themselves.
- Crew still works without Codex. The roles fall back to Claude agents.

## 2. Detect the project's real commands

Read and don't guess. Check `package.json` scripts, `Makefile`, `pyproject.toml`, `Cargo.toml`,
CI workflows (`.github/workflows/*`), and `CLAUDE.md` / `AGENTS.md` / `README` / runbooks. CI is the
best evidence of which gates the project actually trusts.

| Key | Meaning | Examples |
|---|---|---|
| `install` | install deps in a fresh worktree | `npm ci` |
| `typecheck` / `lint` / `test` / `build` | the gates | `npx tsc --noEmit`, `npm run lint`, `npm test` |
| `migrateDev` | apply migrations to a non-production database | `npx supabase db push --db-url $DEV_DB_URL`, `npx prisma migrate dev` |
| `migrateProd` | apply migrations to production | `npx supabase db push` |
| `deploy` | the ONLY sanctioned production deploy command | `pwsh scripts/deploy-prod.ps1` |
| `verifyUrl` | a real page that proves the deploy works | `https://example.com/login` |

- If a project documents a special deploy path (a deploy script, a guard), use exactly that.
  Never `vercel --prod` when a script exists.
- Unknown commands stay `null`. crew:ship stops and asks when it needs one.
- `baseBranch`: `gh repo view --json defaultBranchRef -q .defaultBranchRef.name`.
- `guard.askPatterns`: extra command substrings that must always prompt the user (production
  scripts, production DB CLIs). `guard.denyPatterns`: substrings that must never run.
  `guard.externalWritePatterns`: substrings of commands that write to third-party services (a
  provider's API scripts, `scripts/probes/*-create*`, an SDK CLI) — the guard prompts on them, so
  a "live proof" never creates something at a payment or messaging provider without the owner.
- **The guard matches command text; it is a second lock, not a permission system.** Offer real
  branch protection on the forge, and enable it only after the user says yes:
  ```bash
  gh api -X POST repos/{owner}/{repo}/rulesets --input - <<'JSON'
  {"name":"crew: PRs only on <base>","target":"branch","enforcement":"active",
   "conditions":{"ref_name":{"include":["~DEFAULT_BRANCH"],"exclude":[]}},
   "rules":[{"type":"deletion"},{"type":"non_fast_forward"},{"type":"pull_request","parameters":{"required_approving_review_count":0,"dismiss_stale_reviews_on_push":false,"require_code_owner_review":false,"require_last_push_approval":false,"required_review_thread_resolution":false}}]}
  JSON
  ```
  With this, even a command the guard misses cannot push to the base branch or delete it. Also
  point the user at Claude Code's own permission rules (`/permissions`) for the same commands.
- `limits.parallel`: how many tickets `crew:run` builds at once (default 3). Lower it on a slow
  machine, or when every worktree needs a heavy `install`.
- `tracker`: `local` (the default: tickets are files) or `github` (also mirror the spec and tickets
  as issues).

## 3. Write the config

Start from `${CLAUDE_PLUGIN_ROOT}/templates/crew.config.json`. Keep only the keys that differ from
it, plus `commands` and `baseBranch`. Show the result to the user, adjust, then write
`.crew/config.json`.

Role defaults:
- orchestrator: this session. The strongest Claude model you have, effort medium
- backend: Codex, the strongest builder model your plan has, effort high
- frontend and integration: Opus
- review: Codex, the strongest reviewer model your plan has, effort high
- migrations: Opus

Change a role only if the user asks. For example, to run the backend on Claude only:
`"backend": {"implementer": "agent", "agent": "crew:backend-builder"}`.

## 4. Journal, ignores, attributes

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/bugs.mjs" init --project "<name>"
```

- `.gitignore`: add `.crew/tasks/` and `.crew/worktrees/`. Commit `.crew/config.json`.
- `.gitattributes`: add `BUGS.md merge=union`. Parallel branches that each add journal entries
  then merge without conflicts, and `bugs.mjs check --fix` repairs ids afterwards.
- If the project already has scattered bug or audit docs, offer to import their still-open items
  as journal entries. Don't do it unasked.

## 5. CLAUDE.md section

Append this short section to the project's `CLAUDE.md` (create the file if missing). Keep it short.
The skills carry the detail.

```markdown
## crew
- Problem journal: `BUGS.md`. Before working in an area, check its open entries. Record every
  problem you hit, its root cause and fix, and every security issue — use the `crew:bugs` skill.
- Big tasks run through `/crew:feature`. Production deploys and production migrations happen only
  after the owner approves in chat.
```

**If the owner writes to Claude in an RTL language** (check `git log` messages, the issue tracker,
or how they talk in this session), add this too — mixed-direction lines arrive scrambled on their
screen, and every crew question round and report is full of ids and numbers:

```markdown
- Writing to the owner in Arabic: start every Arabic line with an Arabic word (never an id, a
  version, or a digit), keep one direction per line, put identifiers in backticks at the end of the
  line or in their own table column, and never put an em dash between Arabic and Latin text.
```

The full version, with a worked question round, is in
`${CLAUDE_PLUGIN_ROOT}/references/rtl-output.md`. Offer to put the same rules in the owner's
`~/.claude/CLAUDE.md`, where they apply to every project, not just this one — and only write that
file if they say yes.

## 6. Report

Tell the user in their language:
- what was detected
- what is still `null`
- the role table
- whether Codex is ready

Then commit the setup on a branch, or leave it staged if they prefer.

# crew

**Claude Code and ChatGPT's Codex, working on your code as a team. One builds, the other checks.**

[![test](https://github.com/AhmedTmorgan/crew/actions/workflows/test.yml/badge.svg)](https://github.com/AhmedTmorgan/crew/actions/workflows/test.yml)
[![MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
· [بالعربي](README.ar.md)

The model that wrote the code is the worst one to review it: it already believes it is right. Crew
gives the writing to one model and the checking to another, inside the Claude Code you already use.
It signs in with your own ChatGPT account, and **a free one works**. No API key.

```text
/crew:duo split a bill between friends so the shares always add up to the total
```

```
 you ──▶ Claude writes a precise brief
              ▼
         Codex builds it, in its own copy of your project
              ▼
         Claude re-runs the tests and reads the whole diff ──▶ problems? back to Codex (2 rounds)
              ▼
         a commit on its own branch. You decide what happens to it.
```

## Install

You need [Claude Code](https://code.claude.com), Node 18+, git, and a ChatGPT account.

```bash
npm i -g @openai/codex@latest
codex login
```

Then, inside Claude Code:

```text
/plugin marketplace add AhmedTmorgan/crew
/plugin install crew@crew
/crew:doctor
```

`/crew:doctor` checks everything and tells you the one command to run if something is missing.

## Which command

| You want | Command |
|---|---|
| One feature, fix or refactor, built by Codex and checked by Claude | `/crew:duo <task>` |
| Codex's opinion on the changes you have now | `/crew:duo review` |
| A large feature with several independent parts, built over hours | `/crew:setup` once, then `/crew:feature <feature>` |
| To know why something doesn't work | `/crew:doctor` |

**Start with `/crew:duo`.** It is one task, one branch, and a cost you can predict. `/crew:feature`
is a different scale: read [what it costs](#what-a-full-run-costs-measured) first.

> **Status: early.** It has built real features in a large production codebase, and it has a test
> suite that runs on Linux, macOS and Windows. Expect rough edges, and please
> [open an issue](https://github.com/AhmedTmorgan/crew/issues) when you hit one.

### Isn't there an official Codex plugin?

Yes, [openai/codex-plugin-cc](https://github.com/openai/codex-plugin-cc), and it is good. It gives
Claude Code commands that hand a task or a review to Codex. Crew is the loop around that: the brief,
the separate worktree, the tests re-run by someone who didn't write the code, the fix rounds, and,
for large work, the tickets and the long run. The two can be installed together.

## Which models it uses

Crew runs the **newest** Codex install it finds on your machine, and the first model **your plan**
accepts from each role's list. So the same config works on a free account and on Pro.

- `duo` goes down to a light model if that is what the plan has, because Claude checks all of it.
- The strong roles in `/crew:feature` (backend, reviews) list only strong models. If your plan has
  none, a Claude agent takes the role: a light model reviewing strong work is not a review.
- A usage limit is remembered for a while, so crew doesn't spend another turn to rediscover it.
  `/crew:doctor` shows the current state.

## `/crew:feature`: the whole pipeline

```
you ─▶ intake (numbered question rounds, a recommendation on each, until nothing is open)
        ▼
      spec  →  tickets (vertical slices + blocking edges + what can run in parallel)  →  one "go"
        ▼
      run, on its own, in parallel worktrees:
        per ticket:  build (Codex or Claude) → review by the other → fix loop (≤5 rounds)
                     → merge into crew/<feature> → BUGS.md
        ▼
      final whole-branch review → migrations on dev → PR + CI
        ▼
      ⛔ you approve  →  production migrations  →  merge  →  deploy  →  verify  →  clean up
```

You talk to it twice: at the start, and before anything reaches production. Every decision it takes
on your behalf in between is listed in the final report.

| Command | What it does |
|---|---|
| `/crew:setup` | Once per repo: detects the real test, migration and deploy commands, writes `.crew/config.json`, creates `BUGS.md` |
| `/crew:intake` · `/crew:spec` · `/crew:tickets` · `/crew:run` | The pipeline's stages, one at a time. Say "continue" (or "كمّل") to resume a run |
| `/crew:ship pr` · `/crew:ship release` | PR and CI · merge, deploy, and verify (release needs your approval) |
| `/crew:bugs` | The problem journal |
| `/crew:tdd` · `/crew:diagnosing-bugs` · `/crew:verification-before-completion` · `/crew:context-economy` | Engineering discipline the builders use |
| `/crew:debate-review <PR>` · `/crew:babysit-pr` | Two-model PR review · working through bot review rounds (needs `jq` and bash) |

Pull requests need the [GitHub CLI](https://cli.github.com), signed in.

## How the long run stays alive

- **Ledger:** each ticket is a markdown file whose `**Status:**` line is its progress.
  `.crew/tasks/<slug>/ledger.md` records every start, verdict, fix round, ruling, and completion.
  After compaction, or in a brand-new session, crew trusts the ledger and `git log` over memory,
  and never redoes a finished ticket.
- **Keep-going hook** (Stop): while the run has work, the session isn't allowed to stop, and it's
  told exactly which tickets are ready. It lets the session wait only while dispatched work is
  **provably alive** — no report newer than the ledger's last word on that ticket, and file activity
  within `keepGoing.staleMinutes` (45 by default). A finished report nobody acted on, or a worker
  that went silent, brings the session back instead of letting the run idle. It stops at the
  approval gate, is bound to the session that owns the run, and pauses itself after 3 turns without
  progress or 8 hours on the clock (`keepGoing.maxHours`), so it can never spin or spend forever.
- **SessionStart hook:** announces an unfinished run in a new session and how to resume it.
- **Only four things stop a run:** something irreversible, something security-sensitive, a side
  effect outside the crew branches (merge, deploy, production), or a plan so broken every path is
  a guess. Everything else is decided, recorded as a ruling, and reported at the end.

## Configure (`.crew/config.json`)

Only the keys you change are needed. The defaults are in
[`templates/crew.config.json`](templates/crew.config.json).

```json
{
  "baseBranch": "main",
  "commands": { "typecheck": "npx tsc --noEmit", "lint": "npm run lint", "test": "npm test",
                "migrateProd": "npx prisma migrate deploy", "deploy": "npm run release" },
  "limits": { "parallel": 3, "fixRounds": 5 },
  "keepGoing": { "maxHours": 8 },
  "roles": { "duo": { "model": ["gpt-6.1-sol", "auto"], "effort": "high" } }
}
```

`model` is one name or a list in order of preference; `"auto"` means whatever your account lists.
To pick the Codex install yourself, set `CREW_CODEX_BIN` to its full path.

## What a full run costs, measured

One 7-ticket feature on a large web codebase, 5 tickets finished in 14.6 hours, billed **326M
tokens**, That is about 65M per finished ticket. A small project spends far
less, but this is not a cheap command.

| | tokens | share |
|---|---|---|
| Implementers (7 agents) | 226M | **69%** |
| Orchestrator | 92M | 28% |
| Every review together (8 agents) | 10M | **3%** |

One oversized ticket took 308 turns and 85M tokens by itself, a quarter of the run. **Reviews are
cheap; long implementer sessions are not.**

What crew does about it, cheapest quality cost first:

1. **Codex when it has quota** — backend tickets spend none of the Claude budget.
2. **Fewer turns, same model** — implementers find code with the built-in `LSP` tool (symbols,
   references, ranged reads) instead of opening whole files (`documentSymbol` on an 806-line file
   replaces ~8,600 tokens of source with a symbol map), the codebase is explored once per run
   instead of once per agent, and a ticket that outgrows ~100 tool calls is split rather than
   extended. Install the language-server plugin for your stack (`typescript-lsp`, `pyright-lsp`,
   `gopls-lsp`, …); `crew:setup` checks for it. The rules are in `/crew:context-economy`.
3. **Effort by ticket size** — S → medium, M → high, L → xhigh, on the strongest model. Lower effort
   on the newest model beats an older or smaller model at high effort, and it keeps one cache
   namespace.
4. **A smaller model only for mechanical work.** Crew does not downgrade the implementer by default:
   on a codebase with real conventions a weaker model buys an extra fix round — another implementer
   session plus a review — which costs more than it saved, for worse code.

Use `/crew:feature` for work with several independent slices, where review and a written record
matter. For one feature `/crew:duo` is cheaper and faster, and for a one-line fix plain Claude Code
is. Parallelism buys wall-clock time, not tokens: three agents at once reach a usage limit three
times sooner.

## The problem journal (`BUGS.md`)

There is one file per project, however large, managed by `scripts/bugs.mjs`. Entries have permanent
ids and fixed categories, and record the problem, the root cause, the fix and its commit, and what
is still open. Open security issues are listed first. Secrets never go in it. Crew records problems
per ticket as it goes, the SessionStart hook shows the open items, and a Stop hook asks once per
session to record what was learned.

## Safety rails

- **Guard hook** (PreToolUse on Bash/PowerShell; active in every repository once crew is installed):
  - **Asks you** before anything that changes production or shared state: the project's configured
    deploy and production-migration commands; Vercel, Netlify, Fly, Railway, Cloudflare, Firebase,
    `supabase db push/reset` (anything that is not `--local` or `--dry-run`), Prisma, terraform,
    kubectl and helm; `gh pr merge`; repository visibility, protection, or deletion; a merge,
    rebase or commit made while the base branch is checked out; a push to the base branch;
    `reset --hard` and `clean -fd`; and any command matching `guard.externalWritePatterns` — the
    project's list of scripts that write to third-party APIs, so a "live proof" never creates
    anything at a payment or messaging provider without you.
  - **Blocks** force-pushing or deleting the base branch.
  - **It matches command text, so it is a second lock, not a permission system.** `crew:setup`
    offers to enable real branch protection on the forge, which is the lock that holds when a
    command slips past the text match.
- **A critical or security finding can never be parked.** Fix rounds end, but the finding doesn't:
  it is fixed, or the ticket goes `needs-human` with a journal entry. `tickets.mjs run phase ship`
  refuses mechanically while any open critical entry — or any open high/critical security entry —
  is in `BUGS.md`, whatever was approved earlier.
- **Implementers never commit, push, merge, deploy, or touch production.** The controller commits
  after re-running the gates itself, and reviews run read-only.
- **Worktrees live outside the repo** (`<repo>-crew/`) and are removed as tickets merge.

## Credits

Crew stands on:
- Ahmed Nagdy's [delegate-skills](https://github.com/amElnagdy/delegate-skills) and
  [review-skills](https://github.com/amElnagdy/review-skills)
- Matt Pocock's [skills](https://github.com/mattpocock/skills)
- Jesse Vincent's [superpowers](https://github.com/obra/superpowers)
- the idea behind Anthropic's `ralph-loop` plugin

See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for exactly what was taken and how it was
changed.

## License

MIT

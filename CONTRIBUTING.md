# Contributing

Issues and pull requests are welcome, in English or Arabic.

**Reporting a problem:** include the output of `/crew:doctor` and what you typed. Read it first and
remove any path you would rather not share.

**Changing the code:**

```bash
git clone https://github.com/AhmedTmorgan/crew && cd crew
npm test                       # no dependencies to install, no account needed
claude --plugin-dir .          # try your copy in Claude Code
```

- Plain Node, no dependencies. It has to work on Windows, macOS and Linux.
- A behaviour change comes with a test. The tests use a fake Codex (`tests/fixtures`), so they spend
  nobody's quota.
- `skills/codex-delegate`, `claude-delegate`, `delegate-setup`, `debate-review` and `babysit-pr` are
  vendored. Fix those upstream; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- Bump `version` in `.claude-plugin/plugin.json` and add a line to [CHANGELOG.md](CHANGELOG.md).

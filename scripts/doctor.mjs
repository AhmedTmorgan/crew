#!/usr/bin/env node
/**
 * crew · doctor.mjs — is this machine ready, and if not, what is the one thing to do next?
 *
 *   node doctor.mjs [--cd <project dir>] [--no-probe] [--json]
 *
 * Checks Node, git, the Codex CLI (every install on the machine, and which one crew will run), the
 * ChatGPT login, which model each Codex role gets on this account, and GitHub CLI. The model check
 * sends one tiny read-only prompt per model; --no-probe skips it. It changes nothing, and reads no
 * credential file: the login state comes from `codex login status`.
 * Exit code: 0 when /crew:duo can run, 1 otherwise.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { codexEnv, compareVersions, findCodex, parseVersion } from './codex-env.mjs';
import { codexRoles, loadRoles, probeRoles } from './codex-run.mjs';

const argv = process.argv.slice(2);
if (argv.includes('--help') || argv.includes('-h')) {
  const doc = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0];
  process.stdout.write(`${doc.replace(/^#!.*\n\/\*\*\n?/, '').replace(/^ \* ?/gm, '')}\n`);
  process.exit(0);
}
const cd = argv.includes('--cd') ? path.resolve(argv[argv.indexOf('--cd') + 1] || '.') : process.cwd();
const WIN = process.platform === 'win32';

// Fixed command strings only: npm and codex may be .cmd shims, which need a shell on Windows.
const sh = (command, env = process.env) => {
  const [file, ...args] = command.split(' ');
  const opts = { cwd: cd, env, encoding: 'utf8', timeout: 15_000, windowsHide: true };
  const r = WIN ? spawnSync(command, { ...opts, shell: true }) : spawnSync(file, args, opts);
  return { ok: r.status === 0, out: `${r.stdout || ''}${r.stderr || ''}`.trim() };
};

const checks = [];
const add = (name, state, detail, fix = null) => checks.push({ name, state, detail, fix });

const nodeOk = Number(process.versions.node.split('.')[0]) >= 18;
add('Node', nodeOk ? 'ok' : 'fail', process.versions.node, nodeOk ? null : 'Install Node 18 or newer.');

const git = sh('git --version');
add('git', git.ok ? 'ok' : 'fail', git.ok ? parseVersion(git.out)?.text || git.out : 'not found', git.ok ? null : 'Install git.');
if (git.ok) {
  const head = sh('git rev-parse --verify HEAD').ok;
  add('project', head ? 'ok' : 'fail', head ? cd : `${cd} is not a git repository with a commit`, head ? null : 'Run crew inside a git repository that has at least one commit.');
}

const installs = findCodex();
const codex = installs[0] || null;
if (!codex) add('Codex CLI', 'fail', 'not found', 'npm i -g @openai/codex@latest');
else {
  const latest = parseVersion(sh('npm view @openai/codex version').out);
  const old = latest && compareVersions(codex.version, latest) < 0;
  add('Codex CLI', old ? 'warn' : 'ok', `${codex.version.text} (${codex.source})${old ? `, latest is ${latest.text}` : ''}`,
    old ? 'npm i -g @openai/codex@latest   (an old CLI is refused newer models)' : null);
  for (const other of installs.slice(1)) add('  also found', 'info', `${other.version.text} (${other.source}); crew runs the newest`);
}

let loggedIn = false;
if (codex) {
  const login = sh('codex login status', codexEnv(codex));
  loggedIn = login.ok;
  // Only the kind of login is shown: the status line can carry part of an API key.
  add('Codex login', login.ok ? 'ok' : 'fail', login.ok ? (/chatgpt/i.test(login.out) ? 'signed in with ChatGPT' : 'signed in with an API key') : 'not signed in', login.ok ? null : 'codex login');
}

let duo = Boolean(codex && loggedIn);
if (duo && !argv.includes('--no-probe')) {
  const roles = loadRoles(cd);
  for (const r of await probeRoles(roles, codexRoles(roles), codex)) {
    if (r.role === 'duo') duo = r.ok;
    if (r.ok) add(`role ${r.role}`, 'ok', r.model || "Codex's default model");
    else if (r.fallback) add(`role ${r.role}`, 'info', `Claude, ${r.kind === "model_unavailable" ? "your ChatGPT plan has none of: " + r.wanted.join(", ") : r.detail}`);
    else add(`role ${r.role}`, 'fail', r.detail, r.kind === 'usage_limit' ? 'Wait for the ChatGPT limit to reset.' : 'Set roles.duo.model in .crew/config.json to a model your account lists (codex, then /model).');
  }
}

const gh = sh('gh auth status');
add('GitHub CLI', gh.ok ? 'ok' : 'info', gh.ok ? 'signed in' : 'missing or signed out; only pull requests need it', gh.ok ? null : 'gh auth login');

const ready = { duo: duo && !checks.some(c => c.state === 'fail'), feature: !checks.some(c => c.state === 'fail' && ['Node', 'git', 'project'].includes(c.name)) };
if (argv.includes('--json')) console.log(JSON.stringify({ ready, checks }, null, 2));
else {
  const mark = { ok: 'ok  ', warn: 'warn', fail: 'FAIL', info: '-   ' };
  for (const c of checks) {
    console.log(`${mark[c.state]}  ${c.name.padEnd(18)} ${c.detail}`);
    if (c.fix && c.state !== 'ok') console.log(`${' '.repeat(25)}→ ${c.fix}`);
  }
  console.log(`\n/crew:duo      ${ready.duo ? 'ready' : 'not ready: fix the FAIL lines above'}`);
  console.log(`/crew:feature  ${ready.feature ? (duo ? 'ready' : 'ready, on Claude alone') : 'not ready'}`);
}
process.exitCode = ready.duo ? 0 : 1;

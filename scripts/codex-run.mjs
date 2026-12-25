#!/usr/bin/env node
/**
 * crew · codex-run.mjs — run one crew role on Codex through the bundled codex-delegate relay, and
 * say plainly whether it worked; if not, why, and which Claude agent should take over.
 *
 *   node codex-run.mjs --role <role> --brief <file> --cd <dir> [--session <threadId>] [--read-only]
 *                      [--out-dir <dir>] [--timeout 2h]
 *   node codex-run.mjs --probe [--roles backend,review] [--cd <project dir>]
 *   node codex-run.mjs --limits | --clear-limits
 *
 * The role's model, effort, and fallback agent come from the plugin defaults
 * (templates/crew.config.json) overlaid with the project's .crew/config.json. A role's model may be a
 * list: crew uses the first one this ChatGPT account accepts, and remembers the refusals for a while.
 * A resumed thread (--session) stays on the model that started it. The newest Codex install on the
 * machine is the one that runs (scripts/codex-env.mjs).
 *
 * Prints one JSON verdict on stdout (also written to <out-dir>/verdict.json):
 *   { ok, kind, role, model, effort, threadId, resultPath, fallback, detail, finalMessage }
 * kind: completed | usage_limit | outdated_cli | auth | model_unavailable | codex_missing
 *       | timeout | aborted | failed
 * `fallback` is set only for kinds another model can fix (limit, CLI version, auth, model). A
 * timeout or an ordinary failure is left to the orchestrator: inspect the tree, then retry or re-brief.
 *
 * --probe sends a tiny read-only prompt to each Codex role's model. It proves the CLI, the auth and
 * the model are REACHABLE — it does NOT prove any quota is left: a tiny probe passes happily while a
 * real turn hits the account's usage limit immediately (observed 2026-09-11). So a real usage_limit
 * is remembered instead: its reset time goes to ~/.claude/crew-codex-limits.json, and every later
 * dispatch of that model returns the fallback verdict at once instead of spending a turn to
 * rediscover it. `--limits` prints what is remembered; `--clear-limits` forgets it, along with the
 * models the account refused (use it after changing plan).
 * Exit code: 0 when ok, 1 otherwise (2 for usage errors).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { codexEnv, findCodex, modelLadder, readJson } from './codex-env.mjs';

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RELAY = path.join(PLUGIN_ROOT, 'skills', 'codex-delegate', 'scripts', 'relay.mjs');
const SAFE_TOKEN = /^[A-Za-z0-9._:-]+$/;

// Order matters: an outdated CLI also prints "model metadata not found", which must not read as a
// missing model.
const FAILURE_PATTERNS = [
  ['outdated_cli', /requires a newer version of codex|upgrade to the latest (app|cli|version)/i],
  ['usage_limit', /usage limit|rate[ _-]?limit|quota|too many requests|\b429\b|limit (has been |was )?reached|hit your .*limit|try again (at|in) /i],
  ['auth', /\b401\b|unauthori[sz]ed|not logged in|codex login|authentication (failed|required)|invalid api key/i],
  ['model_unavailable', /model_not_found|model .{0,60}(not found|does not exist|not supported|unavailable)|unknown model|invalid model/i],
];
const FALLBACK_KINDS = new Set(['usage_limit', 'outdated_cli', 'auth', 'model_unavailable', 'codex_missing']);

// ---------- remembered usage limits ----------
// The limit belongs to the account, not to one project, so it lives in the user's Claude directory.
const LIMITS_FILE = path.join(os.homedir(), '.claude', 'crew-codex-limits.json');
// The provider's stated reset time is not reliable: on 2026-09-11 Codex said "try again at Sep 15"
// and the quota was back the next morning. So a remembered limit is a short cooldown that doubles
// if the limit is still there, never a multi-day lockout — it must heal on its own.
const FIRST_COOLDOWN_MS = 20 * 60 * 1000;
const MAX_COOLDOWN_MS = 4 * 60 * 60 * 1000;

/** "try again at Sep 15th, 2026 11:19 AM" → a Date, or null when the message says nothing usable. */
function parseResetTime(text) {
  const m = String(text).match(/try again (?:at|in) ([^".}\\]+)/i);
  if (!m) return null;
  const when = Date.parse(m[1].replace(/(\d+)(st|nd|rd|th)/i, '$1').trim());
  return Number.isNaN(when) ? null : new Date(when);
}

function writeLimits(data) {
  try {
    fs.mkdirSync(path.dirname(LIMITS_FILE), { recursive: true });
    fs.writeFileSync(LIMITS_FILE, `${JSON.stringify(data, null, 2)}\n`);
  } catch { /* remembering is best effort */ }
}

/** Remembered limits that have not expired yet; expired ones are dropped on read. */
function readLimits() {
  const data = readJson(LIMITS_FILE) || {};
  const now = Date.now();
  let changed = false;
  for (const [model, entry] of Object.entries(data)) {
    if (!entry?.until || Date.parse(entry.until) <= now) { delete data[model]; changed = true; }
  }
  if (changed) writeLimits(data);
  return data;
}

// ---------- remembered models ----------
// What each Codex version was refused on this account, and which model each thread runs on. Refusals
// expire, because plans and catalogs change.
const MODELS_FILE = path.join(os.homedir(), '.claude', 'crew-codex-models.json');
const REFUSAL_MS = 6 * 60 * 60 * 1000;

function readModels() {
  const data = readJson(MODELS_FILE) || {};
  const refused = Object.fromEntries(Object.entries(data.refused || {}).filter(([, at]) => Date.now() - Date.parse(at) < REFUSAL_MS));
  return { refused, threads: data.threads || {} };
}

function writeModels(data) {
  try {
    fs.mkdirSync(path.dirname(MODELS_FILE), { recursive: true });
    const threads = Object.fromEntries(Object.entries(data.threads).slice(-200));
    fs.writeFileSync(MODELS_FILE, `${JSON.stringify({ refused: data.refused, threads }, null, 2)}\n`);
  } catch { /* remembering is best effort */ }
}

const refusalKey = (codex, model) => `${model}@${codex.version.text}`;

function rememberRefusal(codex, model) {
  const data = readModels();
  data.refused[refusalKey(codex, model)] = new Date().toISOString();
  writeModels(data);
}

function rememberThread(threadId, model) {
  if (!threadId || !model) return;
  const data = readModels();
  delete data.threads[threadId];
  data.threads[threadId] = model;
  writeModels(data);
}

const activeLimit = model => (model ? readLimits()[model] : null);

function rememberLimit(model, detail) {
  if (!model) return;
  const data = readLimits();
  const previous = data[model];
  // Back off further each time the limit is still there; cap it, and never wait past the provider's
  // own reset time when it gives one.
  const cooldown = Math.min(previous ? (previous.cooldownMs || FIRST_COOLDOWN_MS) * 2 : FIRST_COOLDOWN_MS, MAX_COOLDOWN_MS);
  const stated = parseResetTime(detail);
  const until = new Date(Math.min(Date.now() + cooldown, stated ? stated.getTime() : Infinity));
  data[model] = {
    until: until.toISOString(), cooldownMs: cooldown, attempts: (previous?.attempts || 0) + 1,
    statedReset: stated ? stated.toISOString() : null, noticedAt: new Date().toISOString(),
    detail: String(detail).slice(0, 300),
  };
  writeLimits(data);
}

function fail(message) {
  process.stderr.write(`codex-run: ${message}\n`);
  process.exit(2);
}

function parseArgs(argv) {
  const opts = { readOnly: false, probe: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => { if (argv[i + 1] === undefined) fail(`${arg} needs a value`); return argv[++i]; };
    switch (arg) {
      case '--role': opts.role = value(); break;
      case '--roles': opts.roles = value().split(',').map(s => s.trim()).filter(Boolean); break;
      case '--brief': opts.brief = value(); break;
      case '--cd': opts.cd = value(); break;
      case '--session': opts.session = value(); break;
      case '--out-dir': opts.outDir = value(); break;
      case '--timeout': opts.timeout = value(); break;
      case '--read-only': opts.readOnly = true; break;
      case '--probe': opts.probe = true; break;
      case '--limits': opts.limits = true; break;
      case '--clear-limits': opts.clearLimits = true; break;
      case '--help': case '-h': {
        const doc = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('*/')[0];
        process.stdout.write(`${doc.replace(/^#!.*\n\/\*\*\n?/, '').replace(/^ \* ?/gm, '')}\n`);
        process.exit(0);
      }
      default: fail(`unknown argument ${arg}`);
    }
  }
  return opts;
}

// ---------- config ----------

function gitRoot(dir) {
  const r = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: dir, encoding: 'utf8' });
  // --git-common-dir points at the MAIN checkout's .git even from inside a crew worktree, which is
  // where .crew/config.json lives.
  if (r.status === 0) return path.dirname(r.stdout.trim());
  return dir;
}

export function loadRoles(dir) {
  const defaults = readJson(path.join(PLUGIN_ROOT, 'templates', 'crew.config.json'))?.roles || {};
  const project = readJson(path.join(gitRoot(dir), '.crew', 'config.json'))?.roles || {};
  // Per-role merge: overriding one field (say backend.model) keeps implementer, effort, fallback.
  const roles = { ...defaults };
  for (const [name, role] of Object.entries(project)) roles[name] = { ...defaults[name], ...role };
  return roles;
}

function roleConfig(roles, name) {
  const role = roles[name];
  if (!role) fail(`role "${name}" is not in the crew config (known: ${Object.keys(roles).join(', ')})`);
  if (role.implementer !== 'codex') fail(`role "${name}" runs on "${role.implementer}", not codex — dispatch it as a Claude agent instead`);
  for (const token of [...modelLadder(role), role.effort].filter(Boolean)) {
    if (!SAFE_TOKEN.test(token)) fail(`role "${name}" has an unsafe model or effort: ${token}`);
  }
  return role;
}

// ---------- classification ----------

/** Codex nests its errors as JSON inside JSON; the innermost "message" is the sentence worth showing. */
function readable(text) {
  const messages = [...text.replace(/\\+"/g, '"').matchAll(/"message":\s*"([^"{}]{8,})"/g)].map(m => m[1]);
  return (messages.at(-1) || text).replace(/\s+/g, ' ').trim().slice(0, 300);
}

function classify(raw) {
  // Codex prints this for any model it has no metadata for, including on runs that work. It is a
  // warning, and reading it as "model not found" would hide the real failure.
  const text = raw.replace(/Model metadata for [^\n]{0,80}? not found\.?/gi, '');
  for (const [kind, re] of FAILURE_PATTERNS) {
    const m = text.match(re);
    if (m) {
      const at = Math.max(0, m.index - 120);
      return { kind, detail: readable(text.slice(at, m.index + 400)) };
    }
  }
  return null;
}

/** Error text from a relay run: stderr tail, relay error, and error events from the JSONL stream. */
function failureText(result) {
  const parts = [...(result.stderrTail || []), result.error || ''];
  if (result.eventsPath && fs.existsSync(result.eventsPath)) {
    const lines = fs.readFileSync(result.eventsPath, 'utf8').split('\n').filter(Boolean).slice(-200);
    for (const line of lines) {
      try {
        const ev = JSON.parse(line);
        if (ev.type === 'error' || ev.type === 'turn.failed' || ev.item?.type === 'error') parts.push(JSON.stringify(ev));
      } catch { /* partial line */ }
    }
  }
  return parts.join('\n');
}

function verdictFor(result, role, name) {
  const base = {
    role: name, model: role.model || null, effort: role.effort || null,
    threadId: result.threadId || null, resultPath: result.resultPath || null,
  };
  if (result.status === 'completed') {
    return { ok: true, kind: 'completed', ...base, fallback: null, detail: null, finalMessage: result.finalMessage || '' };
  }
  if (result.status === 'codex_unavailable') {
    return { ok: false, kind: 'codex_missing', ...base, fallback: role.fallback || null, detail: CODEX_MISSING };
  }
  const hit = classify(failureText(result));
  const kind = hit?.kind || (['timeout', 'aborted'].includes(result.status) ? result.status : 'failed');
  return {
    ok: false, kind, ...base,
    fallback: FALLBACK_KINDS.has(kind) ? role.fallback || null : null,
    detail: hit?.detail || (result.stderrTail || []).slice(-3).join(' | ') || result.error || `relay status ${result.status}`,
  };
}

// ---------- modes ----------

const CODEX_MISSING = 'no working Codex CLI found. Install it with: npm i -g @openai/codex@latest, then: codex login';

/** The models to try now: a resumed thread keeps its own; refused ones are skipped unless all are. */
function candidates(role, codex, session) {
  const { refused, threads } = readModels();
  if (session && threads[session]) return [threads[session]];
  const ladder = modelLadder(role);
  const open = ladder.filter(m => !refused[refusalKey(codex, m)]);
  if (open.length) return open;
  // No model named, or every one refused recently: nothing named means Codex's own default.
  return ladder.length ? [] : [null];
}

function dispatch(opts, role, model, outDir, codex) {
  const args = [RELAY, '--brief', path.resolve(opts.brief), '--cd', path.resolve(opts.cd), '--out-dir', outDir];
  if (model) args.push('--model', model);
  if (role.effort) args.push('--effort', role.effort);
  if (opts.readOnly) args.push('--read-only');
  if (opts.session) args.push('--session', opts.session);
  if (opts.timeout) args.push('--timeout', opts.timeout);

  const resultPath = path.join(outDir, 'result.json');
  // A result left by an earlier attempt in this directory must not be read as this one's.
  fs.rmSync(resultPath, { force: true });
  const proc = spawnSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, env: codexEnv(codex) });
  const result = readJson(resultPath) || {
    status: 'failed', error: `relay exited ${proc.status} without result.json`,
    stderrTail: (proc.stderr || '').split('\n').filter(Boolean).slice(-20),
  };
  result.resultPath = fs.existsSync(resultPath) ? resultPath : null;
  return result;
}

function run(opts) {
  for (const key of ['role', 'brief', 'cd']) if (!opts[key]) fail(`--${key} is required (or use --probe)`);
  if (!fs.existsSync(RELAY)) fail(`bundled relay not found at ${RELAY}`);
  const role = roleConfig(loadRoles(opts.cd), opts.role);
  const outDir = path.resolve(opts.outDir || fs.mkdtempSync(path.join(os.tmpdir(), `crew-${opts.role}-`)));
  fs.mkdirSync(outDir, { recursive: true });

  const finish = verdict => {
    fs.writeFileSync(path.join(outDir, 'verdict.json'), `${JSON.stringify(verdict, null, 2)}\n`);
    console.log(JSON.stringify(verdict, null, 2));
    process.exit(verdict.ok ? 0 : 1);
  };
  const stop = (kind, model, detail) => ({
    ok: false, kind, role: opts.role, model, effort: role.effort || null,
    threadId: null, resultPath: null, fallback: role.fallback || null, detail,
  });

  const codex = findCodex()[0];
  if (!codex) finish(stop('codex_missing', null, CODEX_MISSING));

  let verdict = stop('model_unavailable', null, `this ChatGPT account was refused every model of role "${opts.role}" (${modelLadder(role).join(', ')}) with Codex ${codex.version.text}. Use --clear-limits after changing plan or updating Codex.`);
  for (const model of candidates(role, codex, opts.session)) {
    // A limit this account already hit is not worth another turn to rediscover.
    const known = activeLimit(model);
    if (known) finish(stop('usage_limit', model, `known usage limit for ${model}: no dispatch until ${known.until} (seen ${known.noticedAt}). Use --clear-limits to retry sooner.`));
    const result = dispatch(opts, role, model, outDir, codex);
    verdict = verdictFor(result, { ...role, model }, opts.role);
    // The refusal comes before Codex touches a file, so the next model starts from the same tree.
    if (verdict.kind !== 'model_unavailable' || opts.session) break;
    if (model) rememberRefusal(codex, model);
  }
  if (verdict.kind === 'usage_limit') rememberLimit(verdict.model, verdict.detail);
  rememberThread(verdict.threadId, verdict.model);
  finish({ ...verdict, codexVersion: codex.version.text });
}

/** One tiny read-only turn on one model. */
function tryModel(codex, model) {
  const known = activeLimit(model);
  if (known) return Promise.resolve({ ok: false, kind: 'usage_limit', detail: `known usage limit until ${known.until} (seen ${known.noticedAt})` });
  return new Promise(resolve => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-probe-'));
    const args = ['exec', '--json', '--skip-git-repo-check', '-s', 'read-only', '-c', 'model_reasoning_effort=low'];
    if (model) args.push('-m', model);
    args.push('-');
    const win = process.platform === 'win32';
    // codex may be a .cmd shim on Windows, which needs a shell; every argument is a safe token.
    const child = win
      ? spawn(['codex', ...args].join(' '), { cwd: dir, shell: true, env: codexEnv(codex), windowsHide: true })
      : spawn(codex.file, args, { cwd: dir, env: codexEnv(codex) });
    let out = '';
    let timedOut = false;
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    child.stdin.on('error', () => { /* it exited before reading; the output says why */ });
    child.stdin.end('Reply with the single word OK.');
    const timer = setTimeout(() => {
      timedOut = true;
      // The shell is the direct child on Windows, so killing it alone would leave Codex running.
      if (win) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
      else child.kill();
    }, PROBE_TIMEOUT_MS);
    const done = verdict => {
      clearTimeout(timer);
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* temp dir still held; the OS clears it */ }
      resolve(verdict);
    };
    child.on('error', e => done({ ok: false, kind: 'failed', detail: e.message }));
    child.on('close', () => {
      if (/"type":"turn\.completed"/.test(out)) return done({ ok: true, kind: 'completed', detail: null });
      if (timedOut) return done({ ok: false, kind: 'timeout', detail: `no answer in ${PROBE_TIMEOUT_MS / 1000}s` });
      const hit = classify(out);
      return done({ ok: false, kind: hit?.kind || 'failed', detail: hit?.detail || readable(out) });
    });
  });
}
const PROBE_TIMEOUT_MS = 60_000;

/**
 * Which model each Codex role would run on. Each model is asked once, however many roles want it.
 */
export async function probeRoles(roles, names, codex) {
  const asked = new Map();
  const ask = model => { if (!asked.has(model)) asked.set(model, tryModel(codex, model)); return asked.get(model); };
  // Every model at once: a refusal costs nothing, and walking the lists one by one takes a minute.
  if (codex) for (const name of names) for (const model of modelLadder(roleConfig(roles, name))) ask(model);
  const probeRole = async name => {
    const role = roleConfig(roles, name);
    const base = { role: name, wanted: modelLadder(role), fallback: null };
    if (!codex) return { ...base, ok: false, kind: 'codex_missing', model: null, fallback: role.fallback || null, detail: CODEX_MISSING };
    let last = null;
    for (const model of base.wanted.length ? base.wanted : [null]) {
      last = { ...await ask(model), model };
      if (last.kind !== 'model_unavailable') break;
    }
    return { ...base, ...last, fallback: !last.ok && FALLBACK_KINDS.has(last.kind) ? role.fallback || null : null };
  };
  const report = await Promise.all(names.map(probeRole));
  const data = readModels();
  for (const [model, answer] of asked) {
    const { kind } = await answer;
    if (!model) continue;
    if (kind === 'model_unavailable') data.refused[refusalKey(codex, model)] = new Date().toISOString();
    else delete data.refused[refusalKey(codex, model)];
  }
  if (codex) writeModels(data);
  return report;
}

export const codexRoles = roles => Object.keys(roles).filter(n => roles[n].implementer === 'codex');

async function probe(opts) {
  const roles = loadRoles(opts.cd || process.cwd());
  const codex = findCodex()[0] || null;
  const report = await probeRoles(roles, opts.roles || codexRoles(roles), codex);
  console.log(JSON.stringify({
    codex: codex && { version: codex.version.text, file: codex.file, source: codex.source },
    probe: Object.fromEntries(report.map(({ role, ...rest }) => [role, rest])),
    note: 'A passing probe proves the CLI, auth and model are reachable, NOT that quota remains. A real dispatch can still hit the account usage limit; crew then remembers it and routes to the fallback for the rest of the run.',
  }, null, 2));
  process.exitCode = report.every(r => r.ok) ? 0 : 1;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.clearLimits) {
    writeLimits({});
    writeModels({ ...readModels(), refused: {} });
    console.log('forgot every remembered usage limit and refused model');
  } else if (opts.limits) {
    const rows = [
      ...Object.entries(readLimits()).map(([model, e]) => `${model}: no dispatch until ${e.until} (seen ${e.noticedAt})`),
      ...Object.entries(readModels().refused).map(([key, at]) => `${key}: refused by this account (seen ${at})`),
    ];
    console.log(rows.length ? rows.join('\n') : 'no usage limit remembered');
  } else if (opts.probe) await probe(opts);
  else run(opts);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main();

// Which Codex CLI to run, and which models it may use.
//
// Two things break crew on a fresh machine, and both look like "model not supported":
//  - several Codex installs side by side (npm, Homebrew, the desktop app), with an old one first on
//    PATH. Old CLIs are refused models the same account can use from a newer one.
//  - a model name that this ChatGPT plan does not include.
// So crew looks at every install and runs the newest, and a role lists models in order of preference
// instead of naming one.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const WIN = process.platform === 'win32';

export function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; }
}

/** "codex-cli 0.167.0-alpha.4" → { text, parts, pre } ; null when there is no version in the text. */
export function parseVersion(text) {
  const m = String(text || '').match(/(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?/);
  return m ? { text: m[0], parts: [+m[1], +m[2], +m[3]], pre: m[4] || '' } : null;
}

export function compareVersions(a, b) {
  for (let i = 0; i < 3; i++) if (a.parts[i] !== b.parts[i]) return a.parts[i] - b.parts[i];
  if (a.pre === b.pre) return 0;
  if (!a.pre) return 1;
  if (!b.pre) return -1;
  return a.pre.localeCompare(b.pre, undefined, { numeric: true });
}

const pathKey = env => Object.keys(env).find(k => k.toUpperCase() === 'PATH') || 'PATH';

/** Every place a `codex` executable may live, PATH order first, then the desktop app. */
function candidateFiles(env) {
  const names = WIN ? ['codex.exe', 'codex.cmd'] : ['codex'];
  const files = [];
  for (const dir of (env[pathKey(env)] || '').split(path.delimiter).filter(d => path.isAbsolute(d))) {
    // One per directory: the shell would pick the first of these anyway.
    const hit = names.map(n => path.join(dir, n)).find(f => fs.existsSync(f));
    if (hit) files.push({ file: hit, source: 'PATH' });
  }
  if (WIN && env.LOCALAPPDATA) {
    const bin = path.join(env.LOCALAPPDATA, 'OpenAI', 'Codex', 'bin');
    let dirs = [];
    try { dirs = fs.readdirSync(bin); } catch { /* app not installed */ }
    for (const d of dirs) files.push({ file: path.join(bin, d, 'codex.exe'), source: 'desktop app' });
  }
  if (process.platform === 'darwin') files.push({ file: '/Applications/Codex.app/Contents/Resources/codex', source: 'desktop app' });
  return files;
}

function versionOf(file) {
  // .cmd shims need a shell, and a shell needs the path quoted.
  const shell = WIN && /\.cmd$/i.test(file);
  const opts = { encoding: 'utf8', timeout: 15_000, windowsHide: true };
  const r = shell ? spawnSync(`"${file}" --version`, { ...opts, shell }) : spawnSync(file, ['--version'], opts);
  return r.status === 0 ? parseVersion(r.stdout) : null;
}

/**
 * All working Codex installs, newest first. CREW_CODEX_BIN (a full path) overrides the search.
 * Each entry: { file, dir, source, version }.
 */
export function findCodex(env = process.env) {
  const list = env.CREW_CODEX_BIN ? [{ file: env.CREW_CODEX_BIN, source: 'CREW_CODEX_BIN' }] : candidateFiles(env);
  const seen = new Set();
  const found = [];
  for (const { file, source } of list) {
    let real;
    try { real = fs.realpathSync(file); } catch { continue; }
    if (seen.has(real)) continue;
    seen.add(real);
    const version = versionOf(file);
    if (version) found.push({ file, dir: path.dirname(file), source, version });
  }
  return found.sort((a, b) => compareVersions(b.version, a.version));
}

/** An environment in which plain `codex` means the chosen install. */
export function codexEnv(codex, env = process.env) {
  const out = { ...env };
  const key = pathKey(out);
  out[key] = [codex.dir, out[key]].filter(Boolean).join(path.delimiter);
  // cmd.exe looks in the current directory before PATH, and the current directory is the project
  // being worked on: without this, a codex.cmd committed to a repo would run instead of Codex.
  if (WIN) out.NoDefaultCurrentDirectoryInExePath = '1';
  return out;
}

/** Models the account's own catalog lists, as Codex last cached it. */
export function catalogModels(env = process.env) {
  const home = env.CODEX_HOME || path.join(os.homedir(), '.codex');
  return (readJson(path.join(home, 'models_cache.json'))?.models || [])
    .filter(m => m?.slug && m.visibility === 'list').map(m => m.slug);
}

/**
 * A role's models in the order to try them. `model` is a name or a list; the entry "auto" stands for
 * whatever the account's catalog lists, so a role still works after every name in the list retires.
 */
export function modelLadder(role, env = process.env) {
  const wanted = [].concat(role.model ?? []).filter(Boolean);
  return [...new Set(wanted.flatMap(m => (m === 'auto' ? catalogModels(env) : [m])))];
}

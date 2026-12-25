import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WIN = process.platform === 'win32';

export function tempDir(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'crew-test-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return dir;
}

export function repo(t, branch = 'main') {
  const dir = path.join(tempDir(t), 'app');
  fs.mkdirSync(dir);
  const git = (...args) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: dir, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  git('init', '-q', '-b', branch);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'a\n');
  git('add', '-A');
  git('commit', '-qm', 'init');
  const write = (file, text) => {
    const full = path.join(dir, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, typeof text === 'string' ? text : JSON.stringify(text));
    return full;
  };
  return { dir, git, write };
}

/** A directory holding a fake `codex` of the given version; returns the executable's path. */
export function fakeCodex(t, version = '1.0.0') {
  const dir = path.join(tempDir(t), 'with space');
  fs.mkdirSync(dir);
  fs.copyFileSync(path.join(ROOT, 'tests/fixtures/fake-codex.mjs'), path.join(dir, 'fake.mjs'));
  fs.writeFileSync(path.join(dir, 'version.txt'), version);
  const file = path.join(dir, WIN ? 'codex.cmd' : 'codex');
  fs.writeFileSync(file, WIN
    ? `@"${process.execPath}" "%~dp0fake.mjs" %*\r\n`
    : `#!/bin/sh\nexec "${process.execPath}" "$(dirname "$0")/fake.mjs" "$@"\n`, { mode: 0o755 });
  return file;
}

/** Runs a crew script with its own home directory, so tests never see this machine's state. */
export function run(script, args, { cwd, env = {}, input, home } = {}) {
  const r = spawnSync(process.execPath, [path.join(ROOT, script), ...args], {
    cwd, input, encoding: 'utf8', timeout: 60_000,
    env: { ...process.env, CLAUDE_CODE_SESSION_ID: 's1', ...(home ? { HOME: home, USERPROFILE: home, LOCALAPPDATA: home } : {}), ...env },
  });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch { /* not JSON */ }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json };
}

export const ticket = (n, { status = 'todo', blocked = 'none', touches = `area${n}` } = {}) =>
  `# ${n}: Ticket ${n}\n\n**Status:** ${status}\n**Blocked by:** ${blocked}\n**Layers:** backend\n**Touches:** ${touches}\n**Size:** S\n\n## Acceptance criteria\n- [ ] works\n`;

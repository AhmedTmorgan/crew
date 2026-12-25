import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fakeCodex, repo, run, tempDir } from './helpers.mjs';

function setup(t, model = ['strong', 'middle', 'light']) {
  const project = repo(t);
  const home = tempDir(t);
  project.write('.crew/config.json', { roles: { backend: { model }, duo: { model } } });
  const brief = path.join(home, 'brief.md');
  fs.writeFileSync(brief, 'build it');
  const log = path.join(home, 'calls.log');
  const env = { CREW_CODEX_BIN: fakeCodex(t), FAKE_LOG: log };
  const go = (extra = {}, args = [], role = 'backend') => run('scripts/codex-run.mjs',
    ['--role', role, '--brief', brief, '--cd', project.dir, ...args], { cwd: project.dir, home, env: { ...env, ...extra } });
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : []);
  return { project, home, env, go, calls };
}

test('uses the first model the account accepts, and skips a refused one next time', t => {
  const { project, go, calls } = setup(t);
  const first = go({ FAKE_MODELS: 'middle,light' });
  assert.equal(first.json.kind, 'completed', first.stderr);
  assert.equal(first.json.model, 'middle');
  assert.equal(fs.readFileSync(path.join(project.dir, 'built.txt'), 'utf8').trim(), 'middle');
  go({ FAKE_MODELS: 'middle,light' });
  assert.deepEqual(calls(), ['strong', 'middle', 'middle']);
});

test('a resumed thread stays on the model that started it', t => {
  const { go, calls } = setup(t);
  const { threadId } = go({ FAKE_MODELS: 'middle' }).json;
  const resumed = go({ FAKE_MODELS: 'strong,middle' }, ['--session', threadId]);
  assert.equal(resumed.json.model, 'middle');
  assert.equal(calls().at(-1), 'middle');
});

test('hands the role to Claude when every model is refused', t => {
  const { go } = setup(t);
  const r = go({ FAKE_MODELS: '' });
  assert.equal(r.status, 1);
  assert.equal(r.json.kind, 'model_unavailable');
  assert.equal(r.json.fallback, 'crew:backend-builder');
  assert.match(go({ FAKE_MODELS: '' }).json.detail, /refused every model/);
});

test('remembers a usage limit instead of spending another turn on it', t => {
  const { go, calls } = setup(t);
  const env = { FAKE_LIMITED: 'strong', FAKE_MODELS: 'middle' };
  assert.equal(go(env).json.kind, 'usage_limit');
  const again = go(env).json;
  assert.equal(again.kind, 'usage_limit');
  assert.equal(again.fallback, 'crew:backend-builder');
  assert.deepEqual(calls(), ['strong']);
});

test('an ordinary failure is not mistaken for a missing model', t => {
  const { go, calls } = setup(t);
  const r = go({ FAKE_BROKEN: 'strong', FAKE_MODELS: 'middle' });
  assert.equal(r.json.kind, 'failed');
  assert.equal(r.json.fallback, null);
  assert.deepEqual(calls(), ['strong']);
});

test('a read-only run leaves the tree alone', t => {
  const { project, go } = setup(t);
  assert.equal(go({ FAKE_MODELS: 'strong' }, ['--read-only']).json.ok, true);
  assert.equal(fs.existsSync(path.join(project.dir, 'built.txt')), false);
});

test('says how to install Codex when there is none', t => {
  const { go } = setup(t);
  const r = go({ CREW_CODEX_BIN: path.join(tempDir(t), 'nothing') });
  assert.equal(r.json.kind, 'codex_missing');
  assert.match(r.json.detail, /npm i -g @openai\/codex/);
});

test('the probe asks each model once and reports every role', t => {
  const { project, home, env, calls } = setup(t);
  const r = run('scripts/codex-run.mjs', ['--probe', '--roles', 'backend,duo', '--cd', project.dir],
    { cwd: project.dir, home, env: { ...env, FAKE_MODELS: 'light' } });
  assert.equal(r.json.probe.backend.model, 'light');
  assert.equal(r.json.probe.duo.model, 'light');
  assert.deepEqual(calls().sort(), ['light', 'middle', 'strong']);
});

test('doctor: ready with a login, not ready without one', t => {
  const { project, home, env } = setup(t);
  const doctor = extra => run('scripts/doctor.mjs', ['--json', '--cd', project.dir], { cwd: project.dir, home, env: { ...env, FAKE_MODELS: 'light,gpt-6-astra', ...extra } });
  const good = doctor({});
  assert.equal(good.json.ready.duo, true, good.stdout + good.stderr);
  const out = doctor({ FAKE_LOGGED_OUT: '1' });
  assert.equal(out.json.ready.duo, false);
  assert.equal(out.json.checks.find(c => c.name === 'Codex login').fix, 'codex login');
});

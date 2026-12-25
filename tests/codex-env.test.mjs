import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { catalogModels, codexEnv, compareVersions, findCodex, modelLadder, parseVersion } from '../scripts/codex-env.mjs';
import { fakeCodex, tempDir } from './helpers.mjs';

test('versions compare numerically, and a release beats its pre-releases', () => {
  const order = ['0.99.0', '0.154.0', '0.167.0-alpha.4', '0.167.0-alpha.10', '0.167.0', '1.0.0'];
  const shuffled = [...order].reverse().map(parseVersion).sort(compareVersions).map(v => v.text);
  assert.deepEqual(shuffled, order);
  assert.equal(parseVersion('no version here'), null);
});

test('the newest install wins, wherever it is on PATH', t => {
  const [oldOne, newOne] = [fakeCodex(t, '0.154.0'), fakeCodex(t, '0.180.0')];
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k.toUpperCase() === 'PATH' || k === 'LOCALAPPDATA' || k === 'CREW_CODEX_BIN') delete env[k];
  env.PATH = [path.dirname(oldOne), path.dirname(newOne)].join(path.delimiter);
  const found = findCodex(env).filter(c => c.source === 'PATH');
  assert.deepEqual(found.map(c => c.version.text), ['0.180.0', '0.154.0']);
  assert.equal(codexEnv(found[0], env).PATH.split(path.delimiter)[0], path.dirname(newOne));
});

test('"auto" stands for what the account catalog lists', t => {
  const home = tempDir(t);
  fs.writeFileSync(path.join(home, 'models_cache.json'), JSON.stringify({ models: [
    { slug: 'one', visibility: 'list' }, { slug: 'hidden', visibility: 'hide' }, { slug: 'two', visibility: 'list' }] }));
  const env = { CODEX_HOME: home };
  assert.deepEqual(catalogModels(env), ['one', 'two']);
  assert.deepEqual(modelLadder({ model: ['two', 'auto'] }, env), ['two', 'one']);
  assert.deepEqual(modelLadder({ model: 'single' }, env), ['single']);
  assert.deepEqual(modelLadder({}, env), []);
});

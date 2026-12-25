import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ROOT } from './helpers.mjs';

const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');

test('every skill has a name that matches its folder, and a description', () => {
  for (const dir of fs.readdirSync(path.join(ROOT, 'skills'))) {
    const head = read(`skills/${dir}/SKILL.md`).split('---')[1];
    assert.match(head, new RegExp(`^name: ${dir}$`, 'm'), dir);
    assert.match(head, /^description:/m, dir);
  }
});

test('every fallback agent in the default config exists', () => {
  const { roles } = JSON.parse(read('templates/crew.config.json'));
  for (const role of Object.values(roles)) {
    for (const agent of [role.agent, role.fallback].filter(Boolean)) assert.ok(fs.existsSync(path.join(ROOT, 'agents', `${agent.replace('crew:', '')}.md`)), agent);
  }
});

test('the changelog covers the current version', () => {
  const { version } = JSON.parse(read('.claude-plugin/plugin.json'));
  assert.match(read('CHANGELOG.md'), new RegExp(`^## ${version.replaceAll('.', '\\.')}`, 'm'));
});

test('links between the documents resolve', () => {
  for (const doc of ['README.md', 'README.ar.md', 'CONTRIBUTING.md']) {
    for (const [, target] of read(doc).matchAll(/\]\((?!https?:|#)([^)#]+)/g)) assert.ok(fs.existsSync(path.join(ROOT, target)), `${doc} → ${target}`);
  }
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { repo, run, ticket } from './helpers.mjs';

function setup(t, tickets, config = {}) {
  const p = repo(t);
  p.write('.crew/config.json', config);
  tickets.forEach((opts, i) => { const n = String(i + 1).padStart(2, '0'); p.write(`.crew/tasks/f/tickets/${n}-x.md`, ticket(n, opts)); });
  const cli = (...args) => run('scripts/tickets.mjs', [...args, '--task', 'f'], { cwd: p.dir });
  const stop = (session = 's1') => run('hooks/keep-going.mjs', [], { cwd: p.dir, input: JSON.stringify({ cwd: p.dir, session_id: session }) });
  const runFile = path.join(p.dir, '.crew/tasks/f/run.json');
  const state = () => JSON.parse(fs.readFileSync(runFile, 'utf8'));
  const patch = extra => fs.writeFileSync(runFile, JSON.stringify({ ...state(), ...extra }));
  return { p, cli, stop, state, patch };
}

test('frontier: blockers first, no two tickets in the same area, within the parallel limit', t => {
  const { cli } = setup(t, [{ touches: 'api' }, { touches: 'api' }, { touches: 'ui' }, { blocked: '01', touches: 'db' }, { touches: 'docs' }], { limits: { parallel: 2 } });
  const ready = () => cli('frontier', '--json').json.map(x => x.id);
  assert.deepEqual(ready(), ['01', '03']);
  cli('set', '01', 'done');
  assert.deepEqual(ready(), ['02', '03']);
  cli('set', '03', 'done');
  cli('set', '02', 'in-progress');
  assert.deepEqual(ready(), ['04']);
});

test('validate rejects a cycle and an unknown blocker', t => {
  const { cli } = setup(t, [{ blocked: '02' }, { blocked: '01' }, { blocked: '09' }]);
  const r = cli('validate');
  assert.equal(r.status, 1);
  assert.match(r.stdout, /cycle/);
  assert.match(r.stdout, /unknown ticket "09"/);
});

test('the session cannot stop while a ticket is ready, and only its own session is held', t => {
  const { cli, stop } = setup(t, [{}]);
  cli('run', 'start');
  assert.equal(stop('someone-else').stdout, '');
  const held = stop();
  assert.equal(held.json.decision, 'block');
  assert.match(held.json.reason, /T01/);
});

test('the run pauses itself after three turns without progress', t => {
  const { cli, stop, state } = setup(t, [{}]);
  cli('run', 'start');
  for (let i = 0; i < 4; i++) stop();
  assert.equal(state().status, 'paused');
  assert.match(state().reason, /no progress/);
});

test('the run pauses after maxHours, and resuming gives it a new clock', t => {
  const { cli, stop, state, patch } = setup(t, [{}]);
  cli('run', 'start');
  patch({ clockFrom: new Date(Date.now() - 9 * 3_600_000).toISOString() });
  stop();
  assert.equal(state().status, 'paused');
  assert.match(state().reason, /maxHours is 8/);
  cli('run', 'resume');
  assert.equal(stop().json.decision, 'block');
});

test('an open security problem blocks shipping until it is fixed', t => {
  const { p, cli } = setup(t, [{ status: 'done' }]);
  cli('run', 'start');
  const bugs = (...args) => run('scripts/bugs.mjs', args, { cwd: p.dir });
  bugs('init', '--project', 'demo');
  bugs('add', '--title', 'Token leak', '--category', 'security', '--severity', 'high', '--status', 'open', '--problem', 'x');
  const refused = cli('run', 'phase', 'ship');
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /BUG-0001/);
  bugs('update', 'BUG-0001', '--status', 'fixed');
  assert.equal(cli('run', 'phase', 'ship').status, 0);
});

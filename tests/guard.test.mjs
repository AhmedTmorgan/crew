import assert from 'node:assert/strict';
import test from 'node:test';
import { repo, run } from './helpers.mjs';

function setup(t) {
  const p = repo(t);
  p.write('.crew/config.json', { baseBranch: 'main', commands: { deploy: 'npm run release' }, guard: { denyPatterns: ['drop-everything'], externalWritePatterns: ['send-live'] } });
  return {
    p,
    verdict: command => {
      const r = run('hooks/guard.mjs', [], { cwd: p.dir, input: JSON.stringify({ cwd: p.dir, tool_input: { command } }) });
      return r.status === 2 ? 'deny' : r.json?.hookSpecificOutput?.permissionDecision || 'allow';
    },
  };
}

test('blocks rewriting or deleting the base branch', t => {
  const { verdict } = setup(t);
  for (const c of ['git push --force origin main', 'git push origin +main', 'git push origin --delete main', 'git push origin :main', 'drop-everything now']) assert.equal(verdict(c), 'deny', c);
});

test('asks before production, shared state and outside services', t => {
  const { verdict } = setup(t);
  for (const c of ['npm run release', 'vercel --prod', 'npx supabase db push', 'gh pr merge 3', 'git push origin main', 'git reset --hard HEAD~1', 'node send-live.mjs']) assert.equal(verdict(c), 'ask', c);
});

test('stays out of the way of ordinary work on a branch', t => {
  const { p, verdict } = setup(t);
  assert.equal(verdict('git commit -m x'), 'ask');
  p.git('checkout', '-q', '-b', 'crew/x');
  for (const c of ['git commit -m x', 'git push -u origin crew/x', 'npm test', 'npx supabase db push --dry-run']) assert.equal(verdict(c), 'allow', c);
});

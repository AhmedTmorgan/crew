// Stands in for the Codex CLI: the same arguments, events and refusals, no account and no network.
import fs from 'node:fs';
import path from 'node:path';
const args = process.argv.slice(2);
const here = path.dirname(process.argv[1]);
const emit = e => console.log(JSON.stringify(e));
if (args[0] === '--version') { console.log(`codex-cli ${fs.readFileSync(path.join(here, 'version.txt'), 'utf8').trim()}`); process.exit(0); }
if (args[0] === 'login') { console.log('Logged in using ChatGPT'); process.exit(process.env.FAKE_LOGGED_OUT ? 1 : 0); }

const after = flag => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
const model = after('-m');
if (process.env.FAKE_LOG) fs.appendFileSync(process.env.FAKE_LOG, `${model}\n`);
for await (const _ of process.stdin) { /* drain the prompt */ }
emit({ type: 'thread.started', thread_id: after('resume') || `thread-${model}` });
emit({ type: 'item.completed', item: { type: 'error', message: `Model metadata for \`${model}\` not found. Defaulting to fallback metadata; this can degrade performance and cause issues.` } });
const refuse = message => { emit({ type: 'error', message }); emit({ type: 'turn.failed', error: { message } }); process.exit(1); };
if (model === process.env.FAKE_LIMITED) refuse("You've hit your usage limit. Try again in 3 hours.");
if (model === process.env.FAKE_BROKEN) refuse('stream disconnected before completion');
if (!(process.env.FAKE_MODELS || '').split(',').includes(model)) refuse(`The '${model}' model is not supported when using Codex with a ChatGPT account.`);
if (after('-s') !== 'read-only') fs.writeFileSync('built.txt', `${model}\n`);
const out = after('-o');
if (out) fs.writeFileSync(out.replace(/^"|"$/g, ''), 'Status: DONE');
emit({ type: 'turn.completed', usage: {} });

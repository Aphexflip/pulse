import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createDock } from '../server/index.mjs';
import { createTrialLog } from '../server/trial-log.mjs';
import { saveSettings } from '../server/settings.mjs';

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'trial-test-'));

test('only allowed words and numbers are stored, and never the session id', () => {
  const dir = temp(), file = path.join(dir, 'trial.jsonl'), log = createTrialLog({ file });
  log.add({ kind: 'would-warn', rule: 'limit', session: 'secret-session-id', numbers: { pct: 91, command: 'rm x', pct2: 1, count: 'many' } });
  log.add({ kind: 'missed', rule: 'free text from somewhere', session: 'secret-session-id' });
  log.add({ kind: 'my secrets', rule: 'limit' });
  const [a, b, ...rest] = log.list();
  assert.deepEqual(Object.keys(a).sort(), ['kind', 'pct', 'rule', 'session', 't']);
  assert.match(a.session, /^[0-9a-f]{12}$/);
  assert.equal(b.rule, 'other');
  assert.equal(rest.length, 0, 'an unknown kind is not stored');
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /secret|rm x|free text/);
  log.clear();
  assert.deepEqual(log.list(), []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the file stays under its limit by dropping the oldest lines', () => {
  const dir = temp(), file = path.join(dir, 'trial.jsonl'), log = createTrialLog({ file, maxBytes: 2000 });
  for (let i = 0; i < 100; i++) log.add({ kind: 'would-warn', rule: 'loop', session: 's', numbers: { count: i } });
  assert.ok(fs.statSync(file).size <= 2000);
  assert.equal(log.list().at(-1).count, 99);
  fs.rmSync(dir, { recursive: true, force: true });
});

async function run(t, mode, { fromDashboard = true } = {}) {
  const stateDir = temp();
  if (mode) saveSettings(stateDir, { warnings: mode });
  const dock = createDock({ port: 0, stateDir, noTerminal: true, cwd: os.tmpdir(), writeRuntime: false });
  const { port } = await dock.start();
  const seen = [];
  const ws = new (await import('ws')).WebSocket(`ws://127.0.0.1:${port}/`, { origin: `http://127.0.0.1:${port}` });
  ws.on('message', raw => seen.push(JSON.parse(raw)));
  await new Promise(r => ws.on('open', r));
  ws.send(JSON.stringify({ t: 'hello', token: dock.pageToken }));
  const wait = () => new Promise(r => setTimeout(r, 150));
  // Closed even when an assertion fails, or the open server would keep the test run alive.
  t.after(async () => { ws.close(); await dock.close(); fs.rmSync(stateDir, { recursive: true, force: true }); });
  await wait();
  const post = (url, body) => new Promise(resolve => {
    const data = Buffer.from(JSON.stringify(body));
    const req = http.request({ host: '127.0.0.1', port, path: url, method: 'POST', headers: { 'content-length': data.length, 'x-claude-glass-token': dock.hookToken, 'x-claude-glass-session': fromDashboard ? dock.dockSession : 'other' } }, res => { res.resume(); res.on('end', resolve); });
    req.end(data);
  });
  const failure = { hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'npm run secret-thing' }, error: 'Exit code 1\nboom', session_id: 'abc' };
  for (let i = 0; i < 3; i++) await post('/event', failure);
  await post('/event', { hook_event_name: 'SessionStart', source: 'compact', session_id: 'abc' });
  await wait(); // a real reading comes well after a compact; in the same millisecond it counts as stale
  await post('/statusline', { context_window: { used_percentage: 91 }, rate_limits: { five_hour: { used_percentage: 95 } } });
  await post('/event', { hook_event_name: 'UserPromptSubmit', prompt: 'please rewrite the secret server', session_id: 'abc' });
  await post('/event', { hook_event_name: 'UserPromptSubmit', prompt: 'and also rewrite the other part', session_id: 'abc' });
  await wait();
  const file = path.join(stateDir, 'trial.jsonl');
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  return {
    seen, text, ws, wait,
    lines: createTrialLog({ file }).list(),
    file,
  };
}
const warnings = r => r.seen.filter(m => m.t === 'warning').map(m => m.w.rule);
const would = r => r.lines.filter(l => l.kind === 'would-warn').map(l => l.rule);

test('the silent trial records what would have fired, once, and shows nothing', async t => {
  const r = await run(t, null);
  assert.deepEqual(warnings(r), []);
  assert.deepEqual(would(r), ['loop', 'memory', 'limit']);
  assert.deepEqual(r.lines.filter(l => l.kind === 'session').map(l => l.rule), ['compact']);
  assert.doesNotMatch(r.text, /secret|boom|abc/);
  r.ws.send(JSON.stringify({ t: 'feedback', kind: 'missed', rule: 'loop' })); await r.wait();
  r.ws.send(JSON.stringify({ t: 'trial', op: 'list' })); await r.wait();
  assert.equal(r.seen.findLast(m => m.t === 'trial').entries.at(-1).kind, 'missed');
  r.ws.send(JSON.stringify({ t: 'trial', op: 'clear' })); await r.wait();
  assert.deepEqual(r.seen.findLast(m => m.t === 'trial').entries, []);
});

test('on shows warnings as well as recording them', async t => {
  const r = await run(t, 'on');
  assert.ok(warnings(r).includes('loop') && warnings(r).includes('memory'));
  assert.ok(would(r).includes('loop'));
});

test('off neither shows nor records', async t => {
  const r = await run(t, 'off');
  assert.deepEqual(warnings(r), []);
  assert.deepEqual(r.lines, []);
});

test('sessions the dashboard did not start do nothing', async t => {
  const r = await run(t, 'on', { fromDashboard: false });
  assert.deepEqual(warnings(r), []);
  assert.deepEqual(r.lines, []);
});

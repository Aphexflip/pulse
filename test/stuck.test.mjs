import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { StuckDetector } from '../server/stuck.mjs';
import { createDock } from '../server/index.mjs';

const fail = (target, session = 's1', promptId = 'p1') => ({ kind: 'shell', phase: 'end', failed: true, target, session, promptId });
const ok = (target, session = 's1', promptId = 'p1') => ({ kind: 'shell', phase: 'end', failed: false, target, session, promptId });
const edit = (target, promptId = 'p1', session = 's1') => ({ kind: 'edit', phase: 'start', target, promptId, session });
const prompt = (text, session = 's1') => ({ kind: 'prompt', phase: 'start', text: `You asked: “${text}”`, session });

test('fires when the same command fails 3 times in a row', () => {
  const d = new StuckDetector();
  assert.equal(d.feed(fail('npm test')), null);
  assert.equal(d.feed(fail('npm test')), null);
  const a = d.feed(fail('npm test'));
  assert.equal(a.kind, 'stuck');
  assert.equal(a.rule, 'command');
  assert.equal(a.target, 'npm test');
  assert.equal(a.session, 's1');
  assert.equal(a.nudge, 'Run just that command and paste me the exact error.');
});

test('a success of that command resets the count', () => {
  const d = new StuckDetector();
  d.feed(fail('npm test')); d.feed(fail('npm test')); d.feed(ok('npm test'));
  assert.equal(d.feed(fail('npm test')), null);
});

test('does not fire twice for the same streak, but can fire again after a reset', () => {
  const d = new StuckDetector();
  for (let i = 0; i < 3; i++) d.feed(fail('npm test'));
  assert.equal(d.feed(fail('npm test')), null);
  d.feed(ok('npm test'));
  d.feed(fail('npm test')); d.feed(fail('npm test'));
  assert.equal(d.feed(fail('npm test')).rule, 'command');
});

test('four edits to one file alone is routine work, not a loop', () => {
  const d = new StuckDetector();
  for (let i = 0; i < 6; i++) assert.equal(d.feed(edit('a.js')), null);
});

test('file rule: 4 edits to one file plus 2 failed commands in one prompt is a loop', () => {
  const d = new StuckDetector();
  for (let i = 0; i < 4; i++) assert.equal(d.feed(edit('a.js')), null);
  assert.equal(d.feed(fail('npm test')), null);
  const a = d.feed(fail('npm run build'));
  assert.equal(a.rule, 'file');
  assert.equal(a.target, 'a.js');
  assert.equal(a.nudge, 'Stop and tell me what the file should do, in one sentence.');
  assert.equal(d.feed(fail('npm run lint')), null, 'once per streak');
});

test('file rule resets on a new prompt, with or without a promptId', () => {
  const d = new StuckDetector();
  for (let i = 0; i < 4; i++) d.feed(edit('a.js', 'p1'));
  d.feed(fail('x', 's1', 'p2'));
  assert.equal(d.feed(fail('y', 's1', 'p2')), null);
  const e = new StuckDetector();
  const noId = ev => ({ ...ev, promptId: '' });
  for (let i = 0; i < 4; i++) e.feed(noId(edit('a.js')));
  e.feed(prompt('now do something completely different please'));
  e.feed(noId(fail('x')));
  assert.equal(e.feed(noId(fail('y'))), null);
});

test('fires when a prompt repeats 3 times', () => {
  const d = new StuckDetector();
  assert.equal(d.feed(prompt('fix the login page please')), null);
  assert.equal(d.feed(prompt('fix the login page')), null);
  const a = d.feed(prompt('please fix the login page'));
  assert.equal(a.rule, 'prompt');
  assert.equal(a.nudge, 'Tell me what you see on screen right now, not what you expect.');
});

test('different prompts do not count as repeats', () => {
  const d = new StuckDetector();
  for (const t of ['add a login page', 'rename the logo file', 'write the readme intro']) assert.equal(d.feed(prompt(t)), null);
});

test('two sessions never mix their counts', () => {
  const d = new StuckDetector();
  for (let i = 0; i < 2; i++) { assert.equal(d.feed(fail('npm test', 's1')), null); assert.equal(d.feed(fail('npm test', 's2')), null); }
});

test('ignores events it does not understand', () => {
  const d = new StuckDetector();
  assert.equal(d.feed(null), null);
  assert.equal(d.feed({ kind: 'read', phase: 'start', target: 'a.js' }), null);
  assert.equal(d.feed({ kind: 'stuck', phase: 'start' }), null);
});

test('the server publishes a stuck event when real failure events arrive', async () => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-glass-stuck-'));
  const dock = createDock({ port: 0, stateDir, cwd: os.tmpdir(), command: process.execPath });
  const { port } = await dock.start();
  const ws = new WebSocket(`ws://127.0.0.1:${port}/`, { headers: { Origin: `http://127.0.0.1:${port}` } });
  const alert = new Promise(r => ws.on('message', m => { const j = JSON.parse(m.toString()); if (j.t === 'event' && j.ev.kind === 'stuck') r(j.ev); }));
  await new Promise(r => ws.on('open', r));
  ws.send(JSON.stringify({ t: 'hello', token: dock.pageToken, terminal: false }));
  await new Promise(r => setTimeout(r, 150));
  const post = body => new Promise(res => {
    const data = Buffer.from(JSON.stringify(body));
    const req = http.request({ host: '127.0.0.1', port, path: '/event', method: 'POST', headers: { 'content-length': data.length, 'x-claude-glass-token': dock.hookToken } }, r => { r.resume(); res(r.statusCode); });
    req.end(data);
  });
  for (let i = 0; i < 3; i++) await post({ hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'npm test' }, error: 'Exit code 1', session_id: 'abcdef123456', prompt_id: 'p1', tool_use_id: `t${i}`, cwd: os.tmpdir() });
  const ev = await alert;
  assert.equal(ev.rule, 'command');
  assert.match(ev.text, /npm test/);
  ws.close(); await dock.close(); fs.rmSync(stateDir, { recursive: true, force: true });
});

test('prompts under 4 words never count as repeats', () => {
  const d = new StuckDetector();
  for (let i = 0; i < 5; i++) assert.equal(d.feed(prompt('continue')), null);
  for (let i = 0; i < 5; i++) assert.equal(d.feed(prompt('yes go on')), null);
});

test('an interrupted command (the user pressed Esc) does not count', () => {
  const d = new StuckDetector();
  for (let i = 0; i < 5; i++) assert.equal(d.feed({ kind: 'shell', phase: 'end', failed: false, interrupted: true, target: 'npm test', session: 's1', promptId: 'p1' }), null);
});

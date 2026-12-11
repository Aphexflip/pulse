import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { createDock } from '../server/index.mjs';
import { loadSettings, saveSettings } from '../server/settings.mjs';
import { summaryArgs } from '../server/summary.mjs';
import '../web/where-model.js';

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'settings-test-'));
const DEFAULTS = { summary: true, warnings: 'trial', pulse: true };

test('a missing or broken settings file gives the defaults, never warnings on', () => {
  const dir = temp();
  assert.deepEqual(loadSettings(dir), DEFAULTS);
  fs.writeFileSync(path.join(dir, 'settings.json'), '{broken');
  assert.deepEqual(loadSettings(dir), DEFAULTS);
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ warnings: 'loud', summary: 'no' }));
  assert.deepEqual(loadSettings(dir), DEFAULTS);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('saving keeps only known keys with valid values', () => {
  const dir = temp();
  assert.deepEqual(saveSettings(dir, { warnings: 'loud', extra: 1 }), DEFAULTS);
  assert.deepEqual(saveSettings(dir, { summary: false }), { ...DEFAULTS, summary: false });
  assert.deepEqual(loadSettings(dir), { ...DEFAULTS, summary: false });
  assert.deepEqual(saveSettings(dir, null), { ...DEFAULTS, summary: false });
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the summary instruction is left out when switched off', () => {
  assert.deepEqual(summaryArgs([], { isClaude: true, env: {}, enabled: false }), []);
  assert.equal(summaryArgs([], { isClaude: true, env: {} })[0], '--append-system-prompt');
});

test('only the dashboard page can change settings, not the stream view', async () => {
  const stateDir = temp();
  const dock = createDock({ port: 0, stateDir, noTerminal: true, cwd: os.tmpdir() });
  const { port } = await dock.start();
  const connect = hello => new Promise(resolve => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/`, { origin: `http://127.0.0.1:${port}` });
    const seen = [];
    ws.on('message', raw => seen.push(JSON.parse(raw)));
    ws.on('open', () => { ws.send(JSON.stringify(hello)); setTimeout(() => resolve({ ws, seen }), 200); });
  });
  const wait = () => new Promise(r => setTimeout(r, 200));

  const stream = await connect({ t: 'hello', view: 'meter', token: dock.viewToken });
  stream.ws.send(JSON.stringify({ t: 'settings', set: { summary: false } })); await wait();
  assert.equal(loadSettings(stateDir).summary, true);

  const page = await connect({ t: 'hello', token: dock.pageToken });
  assert.deepEqual(page.seen.find(m => m.t === 'ready').settings, DEFAULTS);
  page.ws.send(JSON.stringify({ t: 'settings', set: { summary: false } })); await wait();
  assert.equal(loadSettings(stateDir).summary, false);
  assert.equal(page.seen.findLast(m => m.t === 'settings').settings.summary, false);
  assert.equal(stream.seen.some(m => m.t === 'settings'), false);

  stream.ws.close(); page.ws.close();
  await dock.close(); fs.rmSync(stateDir, { recursive: true, force: true });
});

test('a replayed recording with usage that has no time still fills the request', async () => {
  const dir = temp(), file = path.join(dir, 'r.jsonl');
  fs.writeFileSync(file, [
    { ts: 0, body: { hook_event_name: 'UserPromptSubmit', prompt: 'hi', session_id: 's' } },
    { ts: 100, usage: { id: 'a', input: 1, output: 2, cacheRead: 3, cacheWrite: 4, otherInput: 0, otherOutput: 0, helper: false } },
  ].map(JSON.stringify).join('\n'));
  const dock = createDock({ port: 0, stateDir: dir, noTerminal: true, writeRuntime: false });
  await dock.start();
  await dock.replay(file, 100);
  assert.deepEqual(dock.meterSnapshot().turns.map(t => [t.calls, t.output]), [[1, 2]]);
  await dock.close(); fs.rmSync(dir, { recursive: true, force: true });
});

test('the usage view never turns missing data into zero', () => {
  const W = globalThis.WhereModel;
  for (const none of [null, { calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, helper: 0, other: 0 }]) {
    assert.ok(W.rows(none).every(r => r.value === 'not measured'));
  }
  const rows = W.rows({ calls: 3, input: 1200, output: 8, cacheRead: 45000, cacheWrite: 0, helper: 0, other: 0 });
  assert.deepEqual(rows.map(r => r.value), ['1,200', '8', '45,000', '0', '0', '0', '3']);
  assert.ok(rows.every(r => r.label && r.tip));
  assert.equal(W.line({ calls: 1, output: 12 }), '1 model call · 12 written');
});

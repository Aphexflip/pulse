import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { detectStack, loadMarkers } from '../server/stack.mjs';
import { createDock } from '../server/index.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'claude-glass-stack-'));
const put = (dir, rel, body = '') => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
const ids = list => list.map(s => s.id);

test('detects Cloudflare from wrangler.jsonc and names the file', () => {
  const d = tmp(); put(d, 'wrangler.jsonc', '{}');
  assert.deepEqual(detectStack(d).find(s => s.id === 'cloudflare'), { id: 'cloudflare', label: 'Cloudflare', sub: 'wrangler.jsonc' });
});

test('detects Node and a database from migrations/ and *.sql', () => {
  const d = tmp(); put(d, 'package.json', '{}'); put(d, 'db/schema.sql', 'select 1');
  assert.deepEqual(ids(detectStack(d)).sort(), ['database', 'node']);
  assert.equal(detectStack(d).find(s => s.id === 'database').sub, 'db/schema.sql');
  const e = tmp(); put(e, 'migrations/0001.txt');
  assert.equal(detectStack(e).find(s => s.id === 'database').sub, 'migrations');
});

test('detects GitHub Actions under .github/workflows', () => {
  const d = tmp(); put(d, '.github/workflows/ci.yml');
  assert.ok(ids(detectStack(d)).includes('github-actions'));
});

test('empty folder and missing folder return []', () => {
  assert.deepEqual(detectStack(tmp()), []);
  assert.deepEqual(detectStack(path.join(os.tmpdir(), 'claude-glass-does-not-exist-xyz')), []);
});

test('does not descend into node_modules or .git', () => {
  const d = tmp(); put(d, 'node_modules/x/wrangler.jsonc'); put(d, '.git/hooks/package.json');
  assert.deepEqual(detectStack(d), []);
});

test('stops after maxEntries so a huge tree stays cheap', () => {
  const d = tmp();
  for (let i = 0; i < 20; i++) put(d, `a${String(i).padStart(2, '0')}.txt`);
  put(d, 'wrangler.jsonc');
  assert.deepEqual(detectStack(d, undefined, { maxEntries: 5 }), []);
  assert.ok(ids(detectStack(d)).includes('cloudflare'), 'found with the default limit');
});

test('the server sends the stack in its ready message', async () => {
  const d = tmp(); put(d, 'wrangler.jsonc', '{}');
  const dock = createDock({ port: 0, stateDir: tmp(), cwd: d, command: process.execPath, writeRuntime: false });
  const { port } = await dock.start();
  const ws = new WebSocket(`ws://127.0.0.1:${port}/`, { headers: { Origin: `http://127.0.0.1:${port}` } });
  const ready = new Promise(r => ws.on('message', m => { const j = JSON.parse(m.toString()); if (j.t === 'ready') r(j); }));
  await new Promise(r => ws.on('open', r));
  ws.send(JSON.stringify({ t: 'hello', token: dock.pageToken, terminal: false }));
  const msg = await ready;
  assert.ok(ids(msg.stack).includes('cloudflare'));
  ws.close(); await dock.close();
});

test('after an edit event the server re-detects and broadcasts a changed stack', async () => {
  const d = tmp();
  const dock = createDock({ port: 0, stateDir: tmp(), cwd: d, command: process.execPath, writeRuntime: false });
  const { port } = await dock.start();
  const ws = new WebSocket(`ws://127.0.0.1:${port}/`, { headers: { Origin: `http://127.0.0.1:${port}` } });
  const update = new Promise(r => ws.on('message', m => { const j = JSON.parse(m.toString()); if (j.t === 'stack') r(j.stack); }));
  await new Promise(r => ws.on('open', r));
  ws.send(JSON.stringify({ t: 'hello', token: dock.pageToken, terminal: false }));
  await new Promise(r => setTimeout(r, 150));
  put(d, 'wrangler.jsonc', '{}');
  dock.publish({ kind: 'edit', phase: 'start', text: 'Changing wrangler.jsonc', target: 'wrangler.jsonc' });
  assert.ok(ids(await update).includes('cloudflare'));
  ws.close(); await dock.close();
});

test('a malformed marker list never throws: wrong types are ignored', () => {
  const d = tmp(); put(d, 'package.json', '{}');
  assert.deepEqual(detectStack(d, [{ id: 'x', label: 'x', files: 'package.json' }]), []);
  assert.deepEqual(detectStack(d, 'garbage'), []);
  assert.deepEqual(detectStack(d, [null, 5, { id: 'node', label: 'Node.js', files: ['package.json'] }]).map(s => s.id), ['node']);
});

test('a broken marker file falls back to the last good list instead of throwing', () => {
  const good = loadMarkers();
  assert.ok(good.length > 5);
  const bad = path.join(tmp(), 'markers.json'); fs.writeFileSync(bad, '{ not json');
  assert.deepEqual(loadMarkers(bad), good);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { createDock } from '../server/index.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'claude-glass-replay-'));
const listen = async (dock, port) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/`, { headers: { Origin: `http://127.0.0.1:${port}` } });
  const events = [];
  ws.on('message', m => { const j = JSON.parse(m.toString()); if (j.t === 'event') events.push(j.ev); });
  await new Promise(r => ws.on('open', r));
  ws.send(JSON.stringify({ t: 'hello', token: dock.pageToken, terminal: false }));
  await new Promise(r => setTimeout(r, 150));
  return { ws, events };
};

test('record keeps only events from this dock, drops other windows and rejected posts, and strips sensitive fields', async () => {
  const dir = tmp(), file = path.join(dir, 'rec.jsonl');
  const dock = createDock({ port: 0, stateDir: dir, cwd: dir, command: process.execPath, writeRuntime: false, record: file });
  const { port } = await dock.start();
  const post = (headers, body) => new Promise(res => {
    const data = Buffer.from(JSON.stringify(body));
    const req = http.request({ host: '127.0.0.1', port, path: '/event', method: 'POST', headers: { 'content-length': data.length, ...headers } }, r => { r.resume(); res(r.statusCode); });
    req.end(data);
  });
  const mine = { 'x-claude-glass-token': dock.hookToken, 'x-claude-glass-session': dock.dockSession };
  const other = { 'x-claude-glass-token': dock.hookToken };
  const secret = 'API_KEY=hunter2';
  assert.equal(await post(mine, { hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: 'a.js', note: 'x'.repeat(5000) }, tool_response: { content: secret }, transcript_path: 'C:/secret/t.jsonl', session_id: 's' }), 204);
  assert.equal(await post(other, { hook_event_name: 'Stop', session_id: 'other-window' }), 204);
  assert.equal(await post({ 'x-claude-glass-token': 'wrong', 'x-claude-glass-session': dock.dockSession }, { hook_event_name: 'Stop' }), 403);
  await dock.close();
  const text = fs.readFileSync(file, 'utf8');
  const lines = text.trim().split(String.fromCharCode(10)).map(l => JSON.parse(l));
  assert.equal(lines.length, 1);
  assert.equal(lines[0].body.hook_event_name, 'PostToolUse');
  assert.ok(!text.includes(secret), 'tool_response removed');
  assert.ok(!text.includes('transcript_path'), 'transcript_path removed');
  assert.ok(lines[0].body.tool_input.note.length <= 2001, 'long strings clipped');
});

test('replay publishes recorded events in order, tagged dock:true', async () => {
  const dir = tmp(), file = path.join(dir, 'in.jsonl');
  const base = { session_id: 'abcdef123456', cwd: dir };
  fs.writeFileSync(file, [
    { ts: 1000, body: { hook_event_name: 'UserPromptSubmit', prompt: 'x', ...base } },
    { ts: 3000, body: { hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: path.join(dir, 'a.js') }, ...base } },
    { ts: 6000, body: { hook_event_name: 'Stop', ...base } },
  ].map(l => JSON.stringify(l)).join('\n') + '\n');
  const dock = createDock({ port: 0, stateDir: dir, cwd: dir, command: process.execPath, writeRuntime: false });
  const { port } = await dock.start();
  const { ws, events } = await listen(dock, port);
  await dock.replay(file, 1000);
  await new Promise(r => setTimeout(r, 200));
  assert.deepEqual(events.map(e => e.kind), ['prompt', 'read', 'done']);
  assert.ok(events.every(e => e.dock === true));
  ws.close(); await dock.close();
});

test('replay ignores malformed lines and a missing file', async () => {
  const dir = tmp(), file = path.join(dir, 'bad.jsonl');
  fs.writeFileSync(file, 'not json\n{"ts":1,"body":{"hook_event_name":"Stop"}}\n{"no":"body"}\n\n');
  const dock = createDock({ port: 0, stateDir: dir, cwd: dir, command: process.execPath, writeRuntime: false });
  const { port } = await dock.start();
  const { ws, events } = await listen(dock, port);
  await dock.replay(file, 1000);
  await new Promise(r => setTimeout(r, 150));
  assert.deepEqual(events.map(e => e.kind), ['done']);
  await assert.doesNotReject(dock.replay(path.join(dir, 'missing.jsonl'), 1000));
  ws.close(); await dock.close();
});

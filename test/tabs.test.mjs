import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocket } from 'ws';
import { createDock } from '../server/index.mjs';

let dock, port, stateDir;
before(async () => {
  stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-glass-tabs-'));
  // A stand-in for Claude: says hello, then repeats whatever is typed as "got:<text>".
  const script = 'console.log("hello-from-pty");process.stdin.on("data",d=>console.log("got:"+String(d).trim()));setInterval(()=>{},1000)';
  dock = createDock({ port: 0, stateDir, command: process.execPath, args: ['-e', script], cwd: os.tmpdir() });
  ({ port } = await dock.start());
});
after(async () => { await dock.close(); fs.rmSync(stateDir, { recursive: true, force: true }); });

const until = async (fn, ms = 6000) => { for (let i = 0; i < ms / 50; i++) { if (fn()) return true; await new Promise(r => setTimeout(r, 50)); } return false; };
const post = (headers, body) => new Promise(resolve => {
  const data = Buffer.from(JSON.stringify(body));
  const req = http.request({ host: '127.0.0.1', port, path: '/event', method: 'POST', headers: { 'content-length': data.length, 'x-claude-glass-token': dock.hookToken, ...headers } }, res => { res.resume(); resolve(res.statusCode); });
  req.end(data);
});

test('one dashboard runs several terminals: each tab has its own screen, input and exit', async () => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/`, { headers: { Origin: `http://127.0.0.1:${port}` } });
  await new Promise(r => ws.on('open', r));
  const frames = []; const out = { 1: '', 2: '' };
  ws.on('message', m => { const j = JSON.parse(m.toString()); frames.push(j); if (j.t === 'out') out[j.tab] = (out[j.tab] || '') + j.d; });
  ws.send(JSON.stringify({ t: 'hello', token: dock.pageToken, cols: 80, rows: 24 }));
  assert.ok(await until(() => /hello-from-pty/.test(out[1])), 'tab 1 starts');
  assert.deepEqual(frames.findLast(f => f.t === 'tabs').tabs.map(x => x.id), [1]);

  ws.send(JSON.stringify({ t: 'tab-new', cols: 80, rows: 24 }));
  assert.ok(await until(() => /hello-from-pty/.test(out[2])), 'tab 2 starts on its own');
  const list = frames.findLast(f => f.t === 'tabs');
  assert.deepEqual(list.tabs.map(x => x.id), [1, 2]);
  assert.equal(list.active, 2, 'a new tab becomes the one you are looking at');

  // Typing goes to the tab it names, and to nothing else.
  ws.send(JSON.stringify({ t: 'in', tab: 1, d: 'ping-one\r' }));
  assert.ok(await until(() => /got:ping-one/.test(out[1])));
  await new Promise(r => setTimeout(r, 300));
  assert.doesNotMatch(out[2], /ping-one/);
  // With no tab named, it goes to the active one.
  ws.send(JSON.stringify({ t: 'in', d: 'ping-two\r' }));
  assert.ok(await until(() => /got:ping-two/.test(out[2])));
  assert.doesNotMatch(out[1], /ping-two/);

  // Hook events say which tab they came from. Another window's session is still not shown as ours.
  const mine = new Promise(r => ws.on('message', m => { const j = JSON.parse(m.toString()); if (j.t === 'event' && j.ev.kind === 'read') r(j.ev); }));
  await post({ 'x-claude-glass-session': dock.dockSession }, { hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: path.join(os.tmpdir(), 'a.js') }, cwd: os.tmpdir(), session_id: 'abcd1234ffff' });
  const ev = await mine;
  assert.equal(ev.dock, true); assert.equal(ev.tab, 1);
  const stranger = await new Promise(r => { ws.on('message', m => { const j = JSON.parse(m.toString()); if (j.t === 'event' && j.ev.session === 'zzzz9999') r(j.ev); }); post({ 'x-claude-glass-session': 'not-a-tab' }, { hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: 'b.js' }, cwd: os.tmpdir(), session_id: 'zzzz9999ffff' }); });
  assert.equal(stranger.dock, false);

  // Closing one tab leaves the other running.
  const pid = dock.terminalPid;
  ws.send(JSON.stringify({ t: 'tab-close', tab: 2 }));
  assert.ok(await until(() => frames.some(f => f.t === 'exit' && f.tab === 2)));
  const exit = frames.find(f => f.t === 'exit' && f.tab === 2);
  assert.equal(exit.left, 1);
  assert.deepEqual(frames.findLast(f => f.t === 'tabs').tabs.map(x => x.id), [1]);
  assert.notEqual(dock.terminalPid, pid, 'the terminal you were looking at is gone');
  assert.equal(dock.tabCount, 1);

  // The last tab cannot be closed from the page: that would end the whole session.
  ws.send(JSON.stringify({ t: 'tab-close', tab: 1 }));
  await new Promise(r => setTimeout(r, 300));
  assert.equal(dock.tabCount, 1);
  ws.close();
});

test('a page that comes back gets every tab back, each with its own screen', async () => {
  const a = new WebSocket(`ws://127.0.0.1:${port}/`, { headers: { Origin: `http://127.0.0.1:${port}` } });
  await new Promise(r => a.on('open', r));
  a.send(JSON.stringify({ t: 'hello', token: dock.pageToken, cols: 80, rows: 24 }));
  await new Promise(r => setTimeout(r, 400));
  a.send(JSON.stringify({ t: 'tab-new', cols: 80, rows: 24 }));
  await until(() => dock.tabCount === 2);
  a.close(); await new Promise(r => setTimeout(r, 400));
  const b = new WebSocket(`ws://127.0.0.1:${port}/`, { headers: { Origin: `http://127.0.0.1:${port}` } });
  await new Promise(r => b.on('open', r));
  const resumed = [];
  b.on('message', m => { const j = JSON.parse(m.toString()); if (j.t === 'term-resume') resumed.push(j.tab); });
  b.send(JSON.stringify({ t: 'hello', token: dock.pageToken, cols: 80, rows: 24 }));
  assert.ok(await until(() => resumed.length === 2));
  assert.deepEqual(resumed.sort(), [1, 3]);
  b.close();
});

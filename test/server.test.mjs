import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { createDock } from '../server/index.mjs';

let dock, port, stateDir;
const origin = () => `http://127.0.0.1:${port}`;

before(async () => {
  stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-glass-test-'));
  dock = createDock({ port: 0, stateDir, command: process.execPath, args: ['-e', 'console.log("hello-from-pty");setInterval(()=>{},1000)'], cwd: os.tmpdir() });
  ({ port } = await dock.start());
});
after(async () => { await dock.close(); fs.rmSync(stateDir, { recursive: true, force: true }); });

const post = (headers, body) => new Promise(resolve => {
  const data = Buffer.from(JSON.stringify(body));
  const req = http.request({ host: '127.0.0.1', port, path: '/event', method: 'POST', headers: { 'content-length': data.length, ...headers } }, res => { res.resume(); resolve(res.statusCode); });
  req.end(data);
});
const open = opts => new Promise(resolve => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/`, opts);
  ws.on('unexpected-response', (_q, res) => resolve({ ws, status: res.statusCode }));
  ws.on('open', () => resolve({ ws, status: 101 }));
  ws.on('error', () => {});
});
const closeCode = ws => new Promise(r => ws.on('close', r));
const pageToken = async () => dock.pageToken;

test('each dock makes its own long key, and pages with a foreign Host are refused', async () => {
  assert.match(await pageToken() || '', /^[0-9a-f]{48}$/);
  const status = await new Promise(r => http.get({ host: '127.0.0.1', port, path: '/', headers: { host: 'evil.example' } }, res => { res.resume(); r(res.statusCode); }));
  assert.equal(status, 421);
});

test('runtime file lets the hook script find the server', () => {
  const rt = JSON.parse(fs.readFileSync(path.join(stateDir, 'runtime.json'), 'utf8'));
  assert.equal(rt.port, port);
  assert.equal(rt.token, dock.hookToken);
});

test('WebSocket upgrades need the exact Origin and Host', async () => {
  assert.equal((await open({ headers: { Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await open({})).status, 403);
  assert.equal((await open({ headers: { Origin: origin(), Host: 'evil.example' } })).status, 403);
});

test('wrong page token is closed with 4401', async () => {
  const { ws } = await open({ headers: { Origin: origin() } });
  const closed = closeCode(ws);
  ws.send(JSON.stringify({ t: 'hello', token: 'nope' }));
  assert.equal(await closed, 4401);
});

test('POST /event needs the hook token and rejects any browser Origin', async () => {
  const body = { hook_event_name: 'Stop' };
  assert.equal(await post({ 'content-type': 'application/json' }, body), 403);
  assert.equal(await post({ 'x-claude-glass-token': 'wrong' }, body), 403);
  assert.equal(await post({ 'x-claude-glass-token': dock.hookToken, origin: 'https://evil.example' }, body), 403);
  assert.equal(await post({ 'x-claude-glass-token': dock.hookToken }, body), 204);
});

test('a hook event reaches the page as a plain-English event', async () => {
  const { ws } = await open({ headers: { Origin: origin() } });
  const got = new Promise(r => ws.on('message', m => { const j = JSON.parse(m.toString()); if (j.t === 'event' && j.ev.kind === 'read') r(j.ev); }));
  ws.send(JSON.stringify({ t: 'hello', token: dock.pageToken, terminal: false }));
  await new Promise(r => setTimeout(r, 150));
  await post({ 'x-claude-glass-token': dock.hookToken }, { hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: path.join(os.tmpdir(), 'a.js') }, cwd: os.tmpdir() });
  const ev = await got;
  assert.equal(ev.text, 'Reading a.js to understand it');
  ws.close();
});

test('terminal: output streams, a second terminal is refused, and a dropped page does not end the session', async () => {
  const a = (await open({ headers: { Origin: origin() } })).ws;
  let out = ''; a.on('message', m => { const j = JSON.parse(m.toString()); if (j.t === 'out') out += j.d; });
  a.send(JSON.stringify({ t: 'hello', token: dock.pageToken, cols: 80, rows: 24 }));
  for (let i = 0; i < 40 && !out.includes('hello-from-pty'); i++) await new Promise(r => setTimeout(r, 100));
  assert.match(out, /hello-from-pty/);

  const b = (await open({ headers: { Origin: origin() } })).ws;
  const busy = new Promise(r => b.on('message', m => { if (JSON.parse(m.toString()).t === 'term-busy') r(true); }));
  b.send(JSON.stringify({ t: 'hello', token: dock.pageToken, cols: 80, rows: 24 }));
  assert.equal(await busy, true);
  b.close();

  // A dropped page does not end Claude: the same terminal is still there, and the page that returns gets its screen back.
  const pid = dock.terminalPid;
  a.close(); await new Promise(r => setTimeout(r, 600));
  assert.equal(dock.terminalPid, pid);
  const c = (await open({ headers: { Origin: origin() } })).ws;
  const resumed = new Promise(r => c.on('message', m => { const j = JSON.parse(m.toString()); if (j.t === 'term-resume') r(j.d); }));
  c.send(JSON.stringify({ t: 'hello', token: dock.pageToken, cols: 80, rows: 24 }));
  assert.match(await resumed, /hello-from-pty/);
  assert.equal(dock.terminalPid, pid);
  c.close();
});

test('the stop-reason log records why a page closed, and never holds screen text', async () => {
  await new Promise(r => setTimeout(r, 300));
  const log = fs.readFileSync(path.join(stateDir, 'stop-reasons.log'), 'utf8');
  assert.match(log, /terminal-started pid=\d+/);
  assert.match(log, /page-closed code=\d+ \(terminal kept running\)/);
  assert.match(log, /page-reattached/);
  assert.doesNotMatch(log, /hello-from-pty/);
});

test('the real hook script delivers an event, and exits 0 even when no server is running', async () => {
  const { spawnSync } = await import('node:child_process');
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'hooks', 'pulse-hook.mjs');
  const { ws } = await open({ headers: { Origin: origin() } });
  const got = new Promise(r => ws.on('message', m => { const j = JSON.parse(m.toString()); if (j.t === 'event' && j.ev.kind === 'shell') r(j.ev); }));
  ws.send(JSON.stringify({ t: 'hello', token: dock.pageToken, terminal: false }));
  await new Promise(r => setTimeout(r, 150));
  const payload = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'npm test' }, cwd: os.tmpdir() });
  const run = spawnSync(process.execPath, [script], { input: payload, env: { ...process.env, CLAUDE_GLASS_HOME: stateDir } });
  assert.equal(run.status, 0);
  assert.match((await got).text, /running the tests/);
  ws.close();

  const none = spawnSync(process.execPath, [script], { input: payload, env: { ...process.env, CLAUDE_GLASS_HOME: path.join(stateDir, 'missing') } });
  assert.equal(none.status, 0, 'a missing server must never break Claude');
});

test('pages get anti-framing headers and a strict CSP', async () => {
  const headers = await new Promise(r => http.get({ host: '127.0.0.1', port, path: '/' }, res => { res.resume(); r(res.headers); }));
  assert.equal(headers['x-frame-options'], 'DENY');
  assert.match(headers['content-security-policy'], /frame-ancestors 'none'/);
  assert.match(headers['content-security-policy'], /default-src 'self'/);
});

test('events are tagged dock:true only when they carry this dock session', async () => {
  const seen = [];
  const { ws } = await open({ headers: { Origin: origin() } });
  ws.on('message', m => { const j = JSON.parse(m.toString()); if (j.t === 'event' && j.ev.kind === 'done') seen.push(j.ev.dock); });
  ws.send(JSON.stringify({ t: 'hello', token: dock.pageToken, terminal: false }));
  await new Promise(r => setTimeout(r, 150));
  await post({ 'x-claude-glass-token': dock.hookToken }, { hook_event_name: 'Stop' });
  await post({ 'x-claude-glass-token': dock.hookToken, 'x-claude-glass-session': 'not-it' }, { hook_event_name: 'Stop' });
  await new Promise(r => setTimeout(r, 200));
  assert.deepEqual(seen, [false, false]);
  ws.close();
});

test('the terminal does not inherit a child-session marker from the Claude that started Claude Glass', async () => {
  process.env.CLAUDE_CODE_CHILD_SESSION = '1';
  const script = 'console.log("MARK=" + (process.env.CLAUDE_CODE_CHILD_SESSION || "none")); setInterval(()=>{},1000)';
  const d = createDock({ port: 0, stateDir: stateDir, cwd: os.tmpdir(), command: process.execPath, args: ['-e', script], writeRuntime: false });
  const { port: p } = await d.start();
  const ws = new WebSocket(`ws://127.0.0.1:${p}/`, { headers: { Origin: `http://127.0.0.1:${p}` } });
  let out = '';
  ws.on('message', m => { const j = JSON.parse(m.toString()); if (j.t === 'out') out += j.d; });
  await new Promise(r => ws.on('open', r));
  ws.send(JSON.stringify({ t: 'hello', token: d.pageToken, cols: 80, rows: 24 }));
  for (let i = 0; i < 50 && !out.includes('MARK='); i++) await new Promise(r => setTimeout(r, 100));
  delete process.env.CLAUDE_CODE_CHILD_SESSION;
  assert.match(out, /MARK=none/);
  ws.close(); await d.close();
});

test('idle stop: a server nobody is watching and Claude is not using stops itself, but never while a page is open', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-glass-idle-'));
  let stopped = 0;
  const d = createDock({ port: 0, stateDir: dir, writeRuntime: false, cwd: dir, command: process.execPath, args: ['-e', 'setInterval(()=>{},1000)'], idleStopMs: 400, onIdleStop: () => { stopped += 1; } });
  const { port: p } = await d.start();
  const ws = new WebSocket(`ws://127.0.0.1:${p}/`, { headers: { Origin: `http://127.0.0.1:${p}` } });
  await new Promise(r => ws.on('open', r));
  ws.send(JSON.stringify({ t: 'hello', token: d.pageToken, terminal: false }));
  await new Promise(r => setTimeout(r, 1500));
  assert.equal(stopped, 0, 'a page is open, so it must not stop');
  ws.close();
  for (let i = 0; i < 60 && !stopped; i++) await new Promise(r => setTimeout(r, 100));
  assert.equal(stopped, 1);
  assert.match(fs.readFileSync(path.join(dir, 'stop-reasons.log'), 'utf8'), /idle-stop/);
  await d.close(); fs.rmSync(dir, { recursive: true, force: true });
});

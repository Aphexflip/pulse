// The instrument end to end: what the stream view may see, the status line feed, record and replay.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { createDock } from '../server/index.mjs';

const SECRET = 'SENTINEL-do-not-leak';
const wait = ms => new Promise(r => setTimeout(r, ms));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'claude-glass-stream-'));
const until = async (fn, ms = 6000) => { for (let i = 0; i < ms / 50; i++) { const v = fn(); if (v) return v; await wait(50); } return fn(); };

async function dockWith(opts = {}) {
  const dir = tmp(), projects = path.join(dir, 'projects', 'p');
  fs.mkdirSync(projects, { recursive: true });
  const dock = createDock({ port: 0, stateDir: dir, cwd: dir, command: process.execPath, projectsRoot: path.join(dir, 'projects'), writeRuntime: false, ...opts });
  const { port } = await dock.start();
  return { dock, port, dir, projects };
}
function client(port, hello) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/`, { headers: { Origin: `http://127.0.0.1:${port}` } });
  const frames = [], raw = [];
  ws.on('message', m => { raw.push(m.toString()); frames.push(JSON.parse(m.toString())); });
  const closed = new Promise(r => ws.on('close', r));
  const ready = new Promise(r => ws.on('open', () => { ws.send(JSON.stringify(hello)); setTimeout(r, 150); }));
  const meters = () => frames.filter(f => f.t === 'meter');
  return { ws, frames, raw, closed, ready, meters, last: () => meters().at(-1)?.m };
}
const viewer = (dock, port) => client(port, { t: 'hello', view: 'meter', token: dock.viewToken });
const page = (dock, port, extra = { terminal: false }) => client(port, { t: 'hello', token: dock.pageToken, ...extra });
function post(port, dock, url, body, { session = dock.dockSession, token = dock.hookToken } = {}) {
  return new Promise(resolve => {
    const data = Buffer.from(JSON.stringify(body));
    const req = http.request({ host: '127.0.0.1', port, path: url, method: 'POST', headers: { 'content-length': data.length, 'x-claude-glass-token': token, 'x-claude-glass-session': session } }, r => { r.resume(); resolve(r.statusCode); });
    req.end(data);
  });
}
const get = (port, url) => new Promise(r => http.get({ host: '127.0.0.1', port, path: url }, res => { let b = ''; res.on('data', d => { b += d; }); res.on('end', () => r({ status: res.statusCode, headers: res.headers, body: b })); }));
const usageLine = output => JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { id: 'msg_x', content: [{ type: 'text', text: SECRET }], usage: { input_tokens: 4, output_tokens: output, cache_read_input_tokens: 10, cache_creation_input_tokens: 20 } } }) + '\n';

test('the stream page carries only its own read-only token', async () => {
  const { dock, port } = await dockWith();
  const res = await get(port, '/stream');
  assert.equal(res.status, 200);
  assert.ok(!res.body.includes(dock.viewToken), 'the key comes from the address, never from the page');
  assert.ok(!res.body.includes(dock.pageToken) && !res.body.includes(dock.hookToken));
  assert.ok(!/app\.js|xterm/.test(res.body), 'no terminal or event code on this page');
  assert.equal(res.headers['x-frame-options'], 'DENY');
  assert.ok(!(await get(port, '/')).body.includes(dock.viewToken));
  await dock.close();
});

test('the stream token cannot open the full dock, and the other way round', async () => {
  const { dock, port } = await dockWith();
  const a = client(port, { t: 'hello', token: dock.viewToken });
  assert.equal(await a.closed, 4401);
  const b = client(port, { t: 'hello', view: 'meter', token: dock.pageToken });
  assert.equal(await b.closed, 4401);
  await dock.close();
});

test('nothing private ever reaches the stream view', async () => {
  const { dock, port, projects } = await dockWith();
  const transcript = path.join(projects, 'sess.jsonl');
  fs.writeFileSync(transcript, usageLine(77));
  const full = page(dock, port), view = viewer(dock, port);
  await Promise.all([full.ready, view.ready]);
  const base = { session_id: 's1', cwd: `/home/${SECRET}`, transcript_path: transcript };
  await post(port, dock, '/event', { hook_event_name: 'UserPromptSubmit', prompt: SECRET, ...base });
  await post(port, dock, '/event', { hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: `/home/${SECRET}/${SECRET}.env` }, tool_use_id: 't1', ...base });
  await post(port, dock, '/event', { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: `curl -H ${SECRET}` }, tool_use_id: 't2', ...base });
  await post(port, dock, '/event', { hook_event_name: 'Notification', message: SECRET, ...base });
  await post(port, dock, '/statusline', { session_name: SECRET, cwd: SECRET, transcript_path: transcript, rate_limits: { five_hour: { used_percentage: 19, resets_at: 1795749600, label: SECRET } }, context_window: { used_percentage: 6, context_window_size: 200000 } });
  assert.ok(await until(() => view.last()?.session && view.last()?.limits));
  assert.ok(full.raw.join('').includes(SECRET), 'the full dock does see the work (so this test can fail)');
  assert.ok(!view.raw.join('').includes(SECRET));
  assert.ok(view.frames.every(f => f.t === 'meter'), `only meter frames: ${[...new Set(view.frames.map(f => f.t))]}`);
  assert.equal(view.last().session.output, 77);
  assert.equal(view.last().limits.fiveHour.pct, 19);
  assert.equal(view.last().state, 'unavailable', 'no terminal is running in this test');
  view.ws.close(); full.ws.close(); await dock.close();
});

test('the stream view cannot drive the terminal', async () => {
  const script = 'process.stdin.on("data",d=>console.log("GOT:"+d));console.log("up");setInterval(()=>{},1000)';
  const { dock, port } = await dockWith({ args: ['-e', script] });
  const view = viewer(dock, port);
  await view.ready;
  assert.equal(dock.terminalPid, null, 'a stream view never starts a terminal');
  const full = page(dock, port, { cols: 80, rows: 24 });
  let out = ''; full.ws.on('message', m => { const j = JSON.parse(m.toString()); if (j.t === 'out') out += j.d; });
  await until(() => out.includes('up'));
  view.ws.send(JSON.stringify({ t: 'in', d: 'evil\r' }));
  view.ws.send(JSON.stringify({ t: 'hello', token: dock.pageToken, cols: 80, rows: 24 }));
  view.ws.send(JSON.stringify({ t: 'resize', cols: 20, rows: 5 }));
  await wait(700);
  assert.ok(!out.includes('GOT:'), out);
  assert.ok(view.frames.every(f => f.t === 'meter'));
  view.ws.close(); full.ws.close(); await dock.close();
});

test('the status line feed needs the hook secret and only counts for this terminal', async () => {
  const { dock, port } = await dockWith();
  const body = { rate_limits: { five_hour: { used_percentage: 55 } } };
  assert.equal(await post(port, dock, '/statusline', body, { token: 'wrong' }), 403);
  assert.equal(await post(port, dock, '/statusline', body, { session: 'another-window' }), 204);
  assert.equal(dock.meterSnapshot().limits, null);
  assert.equal(await post(port, dock, '/statusline', body), 204);
  assert.equal(dock.meterSnapshot().limits.fiveHour.pct, 55);
  await dock.close();
});

test('without a terminal the instrument reports unavailable, not zero', async () => {
  const { dock, port } = await dockWith();
  const view = viewer(dock, port);
  await view.ready;
  assert.equal(view.last().state, 'unavailable');
  assert.equal(view.last().live.rate, null);
  view.ws.close(); await dock.close();
});

// A pretend Claude that draws a status line the way the real one does: once in full, then only the digits.
const FAKE = `const E=String.fromCharCode(27),at=c=>E+'[5;'+c+'H';process.stdout.write(at(1)+'✻ Forming… (1s · ↓ 100 tokens)');
let v=100;const i=setInterval(()=>{v+=25;process.stdout.write(at(20)+String(v));if(v>=500)clearInterval(i)},250);setInterval(()=>{},1000);`;

test('a live terminal drives the needle, and a recording replays it with the same readings at any speed', async () => {
  const dir = tmp(), file = path.join(dir, 'rec.jsonl');
  const a = await dockWith({ args: ['-e', FAKE], record: file });
  const full = page(a.dock, a.port, { cols: 80, rows: 24 });
  await full.ready;
  await post(a.port, a.dock, '/statusline', { rate_limits: { five_hour: { used_percentage: 19 } } });
  assert.ok(await until(() => a.dock.meterSnapshot().live.turn === 500, 9000), `turn ${a.dock.meterSnapshot().live.turn}`);
  const lived = a.dock.meterSnapshot().live;
  assert.ok(lived.peak > 70 && lived.peak < 140, `peak ${lived.peak}`);
  assert.ok(full.frames.some(f => f.t === 'spin' && f.stats.rate > 0));
  full.ws.close(); await a.dock.close();

  const text = fs.readFileSync(file, 'utf8');
  assert.ok(text.includes('"spin"'));
  assert.ok(!text.includes('used_percentage') && !text.includes('five_hour'), 'plan usage is never recorded');

  const results = [];
  for (const speed of [1, 5]) {
    const b = await dockWith();
    await b.dock.replay(file, speed);
    const s = b.dock.meterSnapshot();
    assert.equal(s.source, 'replay');
    results.push(s.live);
    await b.dock.close();
  }
  for (const r of results) {
    assert.equal(r.turn, 500);
    assert.ok(Math.abs(r.peak - lived.peak) <= 20, `replayed peak ${r.peak}, live ${lived.peak}`);
  }
  assert.equal(results[0].peak, results[1].peak, 'playback speed changes no reading');
  assert.equal(results[0].avg, results[1].avg);
});

test('replaying a recording made before this feature says there is no token data', async () => {
  const { dock, dir } = await dockWith();
  const file = path.join(dir, 'old.jsonl');
  fs.writeFileSync(file, JSON.stringify({ ts: 0, body: { hook_event_name: 'UserPromptSubmit', prompt: 'x', session_id: 's' } }) + '\n');
  await dock.replay(file, 100);
  const s = dock.meterSnapshot();
  assert.equal(s.live.status, 'off');
  assert.match(s.live.reason, /no token data/i);
  assert.equal(s.live.rate, null);
  await dock.close();
});

test('closing an older Claude Glass does not delete a newer one\'s connection file', async () => {
  const dir = tmp();
  const a = createDock({ port: 0, stateDir: dir, cwd: dir, command: process.execPath });
  await a.start();
  const b = createDock({ port: 0, stateDir: dir, cwd: dir, command: process.execPath });
  const { port } = await b.start();
  await a.close();
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'runtime.json'), 'utf8')).port, port);
  await b.close();
  assert.ok(!fs.existsSync(path.join(dir, 'runtime.json')));
});

test('the real status line script delivers the figures, prints nothing, and survives no server', async () => {
  const { spawn } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const script = fileURLToPath(new URL('../hooks/pulse-statusline.mjs', import.meta.url));
  const dir = tmp();
  const dock = createDock({ port: 0, stateDir: dir, cwd: dir, command: process.execPath });
  await dock.start();
  const run = home => new Promise(resolve => {
    const child = spawn(process.execPath, [script], { env: { ...process.env, CLAUDE_GLASS_HOME: home, CLAUDE_GLASS_SESSION: dock.dockSession } });
    let out = ''; child.stdout.on('data', d => { out += d; });
    child.on('exit', code => resolve({ code, out }));
    child.stdin.end(JSON.stringify({ rate_limits: { seven_day: { used_percentage: 74 } } }));
  });
  assert.deepEqual(await run(dir), { code: 0, out: '' });
  assert.equal(dock.meterSnapshot().limits.sevenDay.pct, 74);
  assert.deepEqual(await run(path.join(dir, 'missing')), { code: 0, out: '' });
  await dock.close();
});

test('a watching page receives every scope point, with no holes, and a replay explains the missing plan figures', async () => {
  // Readings every 100 ms or so, out of step with the 250 ms timer, as a real terminal sends them.
  const busy = FAKE.replace('},250)', '},37)').replace('v+=25', 'v+=4');
  const a = await dockWith({ args: ['-e', busy] });
  const view = viewer(a.dock, a.port);
  await view.ready;
  const full = page(a.dock, a.port, { cols: 80, rows: 24 });
  await until(() => a.dock.meterSnapshot().live.turn >= 500, 9000);
  await wait(600);
  await import('../web/meter-model.js');
  let points = [];
  for (const f of view.meters()) points = globalThis.ClaudeGlassMeterModel.mergePoints(f.history ? [] : points, f.history || f.points || [], f.m.now);
  const gaps = points.slice(1).map((p, i) => p[0] - points[i][0]).filter(d => d !== 250);
  assert.ok(points.length > 10, `points ${points.length}`);
  assert.deepEqual(gaps, []);
  full.ws.close();

  const file = path.join(a.dir, 'old.jsonl');
  fs.writeFileSync(file, JSON.stringify({ ts: 0, body: { hook_event_name: 'Stop', session_id: 's' } }) + '\n');
  await a.dock.replay(file, 100);
  await wait(400);
  assert.match(view.last().limitsNote, /never saved in recordings/i);
  view.ws.close(); await a.dock.close();
});

const thoughtLine = (uuid, thinking, at = new Date().toISOString()) => JSON.stringify({ type: 'assistant', uuid, timestamp: at, message: { id: uuid, content: [{ type: 'thinking', thinking, signature: 'x' }] } }) + '\n';

test('thinking text reaches only the full dock: never the stream view, a recording, or another window', async () => {
  const dir = tmp(), record = path.join(dir, 'rec.jsonl');
  const { dock, port, projects } = await dockWith({ record });
  const mine = path.join(projects, 'mine.jsonl'), other = path.join(projects, 'other.jsonl');
  fs.writeFileSync(mine, thoughtLine('old', 'from an earlier day', '2020-01-01T00:00:00.000Z') + thoughtLine('a', `${SECRET} weighing it`));
  fs.writeFileSync(other, thoughtLine('b', 'another window'));
  const full = page(dock, port), view = viewer(dock, port);
  await Promise.all([full.ready, view.ready]);
  await post(port, dock, '/event', { hook_event_name: 'SessionStart', session_id: 's2', transcript_path: other }, { session: 'another-window' });
  await post(port, dock, '/statusline', { transcript_path: mine });
  const got = () => full.frames.filter(f => f.t === 'thought').map(f => f.item);
  assert.ok(await until(() => got().length));
  await wait(600);
  assert.deepEqual(got().map(i => i.text), [`${SECRET} weighing it`]);
  assert.ok(!view.raw.join('').includes(SECRET));
  assert.ok(!(fs.existsSync(record) && fs.readFileSync(record, 'utf8').includes(SECRET)));
  const late = page(dock, port);
  await late.ready;
  assert.equal(late.frames.find(f => f.t === 'ready').thoughts.length, 1, 'a reloaded page gets the recent lines again');
  for (const c of [full, view, late]) c.ws.close();
  await dock.close();
});

test('the meter carries the pace and the time of the last plan reading', async () => {
  const { dock, port } = await dockWith();
  assert.equal(dock.meterSnapshot().pace, null);
  assert.equal(dock.meterSnapshot().limitsAt, null);
  const before = Date.now();
  await post(port, dock, '/statusline', { rate_limits: { five_hour: { used_percentage: 30, resets_at: Math.round(Date.now() / 1000) + 3600 } } });
  const s = dock.meterSnapshot();
  assert.ok(s.limitsAt >= before);
  assert.equal(s.pace.status, 'collecting');
  await dock.close();
});

test('claude is asked for thinking summaries, other programs are not, and it can be turned off', async () => {
  const { thinkingArgs } = await import('../server/thoughts.mjs');
  assert.deepEqual(thinkingArgs([], { isClaude: true, env: {} }), ['--thinking-display', 'summarized']);
  assert.deepEqual(thinkingArgs(['-e', 'x'], { isClaude: false, env: {} }), ['-e', 'x']);
  assert.deepEqual(thinkingArgs([], { isClaude: true, env: { CLAUDE_GLASS_NO_THINKING: '1' } }), []);
  assert.deepEqual(thinkingArgs(['--thinking-display', 'omitted'], { isClaude: true, env: {} }), ['--thinking-display', 'omitted']);
});

test('typing or resizing after the terminal has exited does not take the dock down', async () => {
  const { dock, port } = await dockWith({ args: ['-e', 'process.exit(0)'] });
  const full = page(dock, port, { cols: 80, rows: 24 });
  await full.ready;
  assert.ok(await until(() => full.frames.some(f => f.t === 'exit')));
  full.ws.send(JSON.stringify({ t: 'resize', cols: 100, rows: 30 }));
  full.ws.send(JSON.stringify({ t: 'in', d: 'x' }));
  await wait(500);
  assert.equal((await get(port, '/')).status, 200);
  full.ws.close(); await dock.close();
});

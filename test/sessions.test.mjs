// Each Claude session (tab) has its own live metrics: one tab finishing or being looked away from must not change
// another tab's readings. Stand-in terminals draw a Claude Code style spinner line so the real screen reader runs.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocket } from 'ws';
import { createDock } from '../server/index.mjs';

// Typing "spin" makes the stand-in draw a spinner whose token count rises about 300 per second.
const SPIN = 'const E=String.fromCharCode;let n=0,t=null;process.stdin.on("data",d=>{if(String(d).includes("spin")&&!t)t=setInterval(()=>{n+=30;process.stdout.write(E(27)+"[2K"+E(13)+E(10043)+" Working"+E(8230)+" (2s "+E(183)+" "+E(8595)+" "+n+" tokens)")},100)});console.log("ready");setInterval(()=>{},1000)';
let dock, port, stateDir, ws, frames;
const until = async (fn, ms = 6000) => { for (let i = 0; i < ms / 50; i++) { if (fn()) return true; await new Promise(r => setTimeout(r, 50)); } return false; };
const post = (pathName, session, body) => new Promise(resolve => {
  const data = Buffer.from(JSON.stringify(body));
  const req = http.request({ host: '127.0.0.1', port, path: pathName, method: 'POST', agent: false, headers: { 'content-length': data.length, 'x-claude-glass-token': dock.hookToken, 'x-claude-glass-session': session } }, res => { res.resume(); resolve(res.statusCode); });
  req.end(data);
});

before(async () => {
  stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-sessions-'));
  dock = createDock({ port: 0, stateDir, command: process.execPath, args: ['-e', SPIN], cwd: os.tmpdir(), projectsRoot: path.join(stateDir, 'projects') });
  ({ port } = await dock.start());
  ws = new WebSocket(`ws://127.0.0.1:${port}/`, { headers: { Origin: `http://127.0.0.1:${port}` } });
  frames = [];
  ws.on('message', m => frames.push(JSON.parse(m.toString())));
  await new Promise(r => ws.on('open', r));
  ws.send(JSON.stringify({ t: 'hello', token: dock.pageToken, cols: 100, rows: 30 }));
  await until(() => dock.tabCount === 1);
  ws.send(JSON.stringify({ t: 'tab-new', cols: 100, rows: 30 }));
  await until(() => dock.tabCount === 2);
});
after(async () => { ws.close(); await dock.close(); fs.rmSync(stateDir, { recursive: true, force: true }); });

test('defect: another tab finishing does not zero the live rate of the tab that is still writing', async () => {
  const s = dock.tabSessions;
  ws.send(JSON.stringify({ t: 'focus', tab: 1 }));
  await post('/event', s.get(1), { hook_event_name: 'UserPromptSubmit', prompt: 'write the parser please now', session_id: 'aaaa1111' });
  ws.send(JSON.stringify({ t: 'in', tab: 1, d: 'spin\r' }));
  assert.ok(await until(() => (dock.meterSnapshot().live.rate ?? 0) > 50), 'tab 1 is generating');
  await post('/event', s.get(2), { hook_event_name: 'UserPromptSubmit', prompt: 'something else entirely here', session_id: 'bbbb2222' });
  await post('/event', s.get(2), { hook_event_name: 'Stop', session_id: 'bbbb2222' });
  await new Promise(r => setTimeout(r, 300));
  assert.ok((dock.meterSnapshot().live.rate ?? 0) > 50, `tab 1 still reads as generating (${dock.meterSnapshot().live.rate})`);
  assert.equal(dock.meterSnapshot().state, 'generating');
});

test('defect: the context gauge belongs to the tab you look at, never to the one you looked at before', async () => {
  const s = dock.tabSessions;
  ws.send(JSON.stringify({ t: 'focus', tab: 1 }));
  await new Promise(r => setTimeout(r, 100));
  await post('/statusline', s.get(1), { context_window: { used_percentage: 42, context_window_size: 200000 } });
  assert.equal(dock.meterSnapshot().context?.pct, 42);
  ws.send(JSON.stringify({ t: 'focus', tab: 2 }));
  await new Promise(r => setTimeout(r, 100));
  assert.equal(dock.meterSnapshot().context, null, 'tab 2 has no context reading of its own yet');
  await post('/statusline', s.get(2), { context_window: { used_percentage: 7, context_window_size: 200000 } });
  assert.equal(dock.meterSnapshot().context?.pct, 7);
  ws.send(JSON.stringify({ t: 'focus', tab: 1 }));
  await new Promise(r => setTimeout(r, 100));
  assert.equal(dock.meterSnapshot().context?.pct, 42, 'each tab keeps its own reading');
});

test('plan limits are plan-wide: a reading from any tab shows in every tab', async () => {
  const s = dock.tabSessions;
  await post('/statusline', s.get(2), { rate_limits: { five_hour: { used_percentage: 33, resets_at: Math.floor(Date.now() / 1000) + 3600 } } });
  ws.send(JSON.stringify({ t: 'focus', tab: 1 }));
  await new Promise(r => setTimeout(r, 100));
  assert.equal(dock.meterSnapshot().limits?.fiveHour?.pct, 33);
});

test('switching tabs sends the page that tab\'s own scope history', async () => {
  const before = frames.length;
  ws.send(JSON.stringify({ t: 'focus', tab: 2 }));
  assert.ok(await until(() => frames.slice(before).some(f => f.t === 'meter' && Array.isArray(f.history))));
});

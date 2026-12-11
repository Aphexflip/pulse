// The server decides which sessions' events a page receives. A page that asks for its own sessions ("dock") never
// gets another Claude Code window's prompts, commands or file names, not even in the backlog sent on connect.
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
  stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-scope-'));
  dock = createDock({ port: 0, stateDir, command: process.execPath, args: ['-e', 'setInterval(()=>{},1000)'], cwd: os.tmpdir(), projectsRoot: path.join(stateDir, 'projects') });
  ({ port } = await dock.start());
});
after(async () => { await dock.close(); fs.rmSync(stateDir, { recursive: true, force: true }); });

const post = (session, body) => new Promise(resolve => {
  const data = Buffer.from(JSON.stringify(body));
  const headers = { 'content-length': data.length, 'x-claude-glass-token': dock.hookToken };
  if (session) headers['x-claude-glass-session'] = session;
  const req = http.request({ host: '127.0.0.1', port, path: '/event', method: 'POST', agent: false, headers }, res => { res.resume(); resolve(res.statusCode); });
  req.end(data);
});
const page = async hello => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/`, { headers: { Origin: `http://127.0.0.1:${port}` } });
  const frames = [];
  ws.on('message', m => frames.push(m.toString()));
  await new Promise(r => ws.on('open', r));
  ws.send(JSON.stringify({ t: 'hello', token: dock.pageToken, terminal: false, ...hello }));
  await new Promise(r => setTimeout(r, 150));
  return { ws, frames };
};
const OTHER = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'cat other-window-secret.txt' }, cwd: os.tmpdir(), session_id: 'other999' };
const MINE = s => ({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: path.join(os.tmpdir(), 'mine.js') }, cwd: os.tmpdir(), session_id: s });

test('a page asking for its own sessions never receives another window\'s events, live or as a phase', async () => {
  const { ws, frames } = await page({ scope: 'dock' });
  await post('', OTHER);
  await post(dock.dockSession, MINE('mine1111'));
  await new Promise(r => setTimeout(r, 300));
  const all = frames.join('\n');
  assert.doesNotMatch(all, /other-window-secret/);
  assert.doesNotMatch(all, /other999/);
  assert.match(all, /mine\.js/, 'its own session still arrives');
  ws.close();
});

test('the backlog sent on connect is filtered the same way', async () => {
  await post('', OTHER);
  const { ws, frames } = await page({ scope: 'dock' });
  const ready = frames.map(f => JSON.parse(f)).find(f => f.t === 'ready');
  assert.ok(ready);
  assert.ok(ready.replay.every(ev => ev.dock), 'only this dashboard\'s own events');
  assert.ok(ready.phases.every(p => p.dock));
  ws.close();
});

test('widening the scope to all sessions sends the missed backlog, then live events from everywhere', async () => {
  const { ws, frames } = await page({ scope: 'dock' });
  ws.send(JSON.stringify({ t: 'scope', scope: 'all' }));
  await new Promise(r => setTimeout(r, 200));
  const backlog = frames.map(f => JSON.parse(f)).find(f => f.t === 'backlog');
  assert.ok(backlog && backlog.replay.some(ev => !ev.dock), 'other sessions arrive once asked for');
  await post('', { ...OTHER, tool_input: { command: 'echo later' } });
  await new Promise(r => setTimeout(r, 200));
  assert.match(frames.join('\n'), /echo later/);
  ws.send(JSON.stringify({ t: 'scope', scope: 'dock' }));
  await new Promise(r => setTimeout(r, 100));
  const before = frames.length;
  await post('', { ...OTHER, tool_input: { command: 'echo after-narrowing' } });
  await new Promise(r => setTimeout(r, 200));
  assert.doesNotMatch(frames.slice(before).join('\n'), /after-narrowing/);
  ws.close();
});

test('an unknown scope value is treated as the narrow one', async () => {
  const { ws, frames } = await page({ scope: 'everything-please' });
  await post('', { ...OTHER, tool_input: { command: 'echo nope' } });
  await new Promise(r => setTimeout(r, 200));
  assert.doesNotMatch(frames.join('\n'), /echo nope/);
  ws.close();
});

// Regression tests for defects found in an audit of Pulse.
// Every test here runs on port 0 with a throwaway state folder: never the real dashboard's.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { createDock } from '../server/index.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const HOOK = path.join(here, '..', 'hooks', 'pulse-hook.mjs');
let dock, port, stateDir;

before(async () => {
  stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-regress-'));
  dock = createDock({ port: 0, stateDir, command: process.execPath, args: ['-e', 'setInterval(()=>{},1000)'], cwd: os.tmpdir(), projectsRoot: path.join(stateDir, 'projects') });
  ({ port } = await dock.start());
});
after(async () => { await dock.close(); fs.rmSync(stateDir, { recursive: true, force: true }); });

const page = async (hello = {}) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/`, { headers: { Origin: `http://127.0.0.1:${port}` } });
  const frames = [];
  ws.on('message', m => frames.push(JSON.parse(m.toString())));
  await new Promise(r => ws.on('open', r));
  ws.send(JSON.stringify({ t: 'hello', token: dock.pageToken, terminal: false, ...hello }));
  await new Promise(r => setTimeout(r, 150));
  return { ws, frames };
};
const until = async (fn, ms = 4000) => { for (let i = 0; i < ms / 50; i++) { if (fn()) return true; await new Promise(r => setTimeout(r, 50)); } return false; };
const runHook = payload => spawnSync(process.execPath, [HOOK], { input: JSON.stringify(payload), env: { ...process.env, CLAUDE_GLASS_HOME: stateDir, PULSE_HOME: '' } });

test('defect: a tool result over 256 KB still reaches the page, so its step does not stay "running"', async () => {
  const { ws, frames } = await page();
  const big = 'x'.repeat(1024 * 1024);
  const run = runHook({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_use_id: 'toolu_big', tool_input: { file_path: path.join(os.tmpdir(), 'big.log') }, tool_response: { content: big }, cwd: os.tmpdir() });
  assert.equal(run.status, 0);
  assert.ok(await until(() => frames.some(f => f.t === 'event' && f.ev.kind === 'read' && f.ev.phase === 'end' && f.ev.toolUseId === 'toolu_big')), 'the end event arrives');
  ws.close();
});

test('defect: a failed tool with a huge result still counts as failed', async () => {
  const { ws, frames } = await page();
  const run = runHook({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 'toolu_fail', tool_input: { command: 'npm test' }, tool_response: { is_error: true, stdout: 'y'.repeat(600 * 1024) }, cwd: os.tmpdir() });
  assert.equal(run.status, 0);
  assert.ok(await until(() => frames.some(f => f.t === 'event' && f.ev.toolUseId === 'toolu_fail')));
  assert.equal(frames.find(f => f.t === 'event' && f.ev.toolUseId === 'toolu_fail').ev.failed, true);
  ws.close();
});

test('the hook never forwards tool results it does not need', async () => {
  // A stand-in server records exactly what the hook sends.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-hookbody-'));
  let body = '';
  const srv = http.createServer((req, res) => { req.on('data', c => { body += c; }); req.on('end', () => res.writeHead(204).end()); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  fs.writeFileSync(path.join(dir, 'runtime.json'), JSON.stringify({ port: srv.address().port, token: 't', pid: process.pid }));
  // Not spawnSync: that would block this process, and with it the stand-in server.
  const { spawn } = await import('node:child_process');
  const child = spawn(process.execPath, [HOOK], { env: { ...process.env, CLAUDE_GLASS_HOME: dir, PULSE_HOME: '' } });
  child.stdin.end(JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_response: { content: 'SECRET-FILE-CONTENT' }, tool_input: { file_path: 'a' } }));
  await new Promise(r => child.on('exit', r));
  srv.close(); fs.rmSync(dir, { recursive: true, force: true });
  assert.ok(body.length > 0, 'the hook posted');
  assert.doesNotMatch(body, /SECRET-FILE-CONTENT/);
});

test('an event too big even after clipping is sent as a marked summary, not dropped', async () => {
  const { ws, frames } = await page();
  const edits = Array.from({ length: 50 }, (_, i) => ({ old_string: String(i).repeat(9000), new_string: 'n'.repeat(9000) }));
  const run = runHook({ hook_event_name: 'PreToolUse', tool_name: 'MultiEdit', tool_use_id: 'toolu_huge', tool_input: { file_path: path.join(os.tmpdir(), 'h.js'), edits }, cwd: os.tmpdir() });
  assert.equal(run.status, 0);
  assert.ok(await until(() => frames.some(f => f.t === 'event' && f.ev.toolUseId === 'toolu_huge')), 'a start event still arrives');
  ws.close();
});

test('a body over the limit from an older hook is refused with 413 and written in the stop-reason diary', async () => {
  const data = Buffer.from(JSON.stringify({ hook_event_name: 'PostToolUse', tool_response: 'z'.repeat(300 * 1024) }));
  const status = await new Promise(resolve => {
    const req = http.request({ host: '127.0.0.1', port, path: '/event', method: 'POST', agent: false, headers: { 'content-length': data.length, 'x-claude-glass-token': dock.hookToken } }, res => { res.resume(); resolve(res.statusCode); });
    req.on('error', () => resolve('reset'));
    req.end(data);
  });
  assert.ok(status === 413 || status === 'reset');
  assert.ok(await until(() => /oversized-event/.test(fs.readFileSync(path.join(stateDir, 'stop-reasons.log'), 'utf8'))));
});

test('defect: the stream view stops and explains when its key is refused, instead of reloading forever', async () => {
  await import('../web/stream-model.js');
  const refused = globalThis.StreamModel.onClose(4401);
  assert.equal(refused.retry, false);
  assert.match(refused.message, /no valid key/);
  assert.equal(globalThis.StreamModel.onClose(1006).retry, true, 'a dashboard that stopped is still retried');
});

test('the stream view page loads its close rule', async () => {
  const html = await new Promise(r => http.get({ host: '127.0.0.1', port, path: '/stream', agent: false }, res => { let s = ''; res.on('data', c => { s += c; }); res.on('end', () => r(s)); }));
  assert.match(html, /stream-model\.js/);
  const js = await new Promise(r => http.get({ host: '127.0.0.1', port, path: '/stream-model.js', agent: false }, res => { res.resume(); r(res.statusCode); }));
  assert.equal(js, 200);
});

test('defect: the thinking-flag probe never passes a prompt, so it cannot reach a model even if unknown options were ignored', async () => {
  const { knowsThinkingFlag } = await import('../server/thoughts.mjs');
  let seen = null;
  knowsThinkingFlag('claude', (_cmd, args) => { seen = args; return { stderr: '' }; });
  assert.ok(seen, 'the probe ran');
  assert.ok(!seen.includes('-p') && !seen.includes('--print'), `no print-mode prompt in ${seen.join(' ')}`);
});

test('defect: the probe runs without blocking the server, and its answer is cached per Claude Code build', async () => {
  const { probeThinkingFlag } = await import('../server/thoughts.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-probe-'));
  let ticks = 0; const t = setInterval(() => { ticks += 1; }, 10);
  let calls = 0;
  const slow = () => new Promise(r => { calls += 1; setTimeout(() => r({ stderr: "error: unknown option '--claude-glass-probe'" }), 300); });
  let first;
  try { first = await probeThinkingFlag(process.execPath, { stateDir: dir, run: slow }); } finally { clearInterval(t); }
  assert.equal(first, true);
  assert.ok(ticks >= 10, `timers kept running while it waited (${ticks})`);
  assert.equal(await probeThinkingFlag(process.execPath, { stateDir: dir, run: slow }), true);
  assert.equal(calls, 1, 'the second start uses the cached answer');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('PULSE_* settings are read first and the older CLAUDE_GLASS_* names still work', async () => {
  const { envVar } = await import('../server/env.mjs');
  assert.equal(envVar('PORT', { PULSE_PORT: '5', CLAUDE_GLASS_PORT: '6' }), '5');
  assert.equal(envVar('PORT', { CLAUDE_GLASS_PORT: '6' }), '6');
  assert.equal(envVar('PORT', { PULSE_PORT: '', CLAUDE_GLASS_PORT: '6' }), '6', 'an empty new name does not hide the old one');
  assert.equal(envVar('PORT', {}), undefined);
});

test('the shown product name comes from one place on each side, and the page loads it first', async () => {
  const { PRODUCT_NAME } = await import('../server/brand.mjs');
  await import('../web/brand.js');
  assert.equal(globalThis.Brand.name, PRODUCT_NAME, 'server and page agree');
  const { SUMMARY_PROMPT } = await import('../server/summary.mjs');
  assert.ok(SUMMARY_PROMPT.includes(PRODUCT_NAME));
  for (const page of ['web/index.html', 'web/stream.html']) {
    const html = fs.readFileSync(path.join(here, '..', page), 'utf8');
    const first = html.match(/<script src="([^"]+)"/)[1];
    assert.equal(first, '/brand.js', `${page} loads the name before anything that shows it`);
  }
});

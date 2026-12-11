import test from 'node:test';
import assert from 'node:assert/strict';
import { PhaseTracker, isAnswer } from '../server/phase.mjs';

const S = 's1';
const ev = (kind, phase, extra = {}) => ({ kind, phase, session: S, ts: 1000, ...extra });

test('a prompt becomes thinking and names the model as the thing being waited for', () => {
  const t = new PhaseTracker();
  const p = t.feed(ev('prompt', 'start', { ts: 5000 }));
  assert.equal(p.phase, 'thinking');
  assert.match(p.waitFor, /Anthropic/);
  assert.equal(p.since, 5000);
  assert.equal(p.session, S);
});

test('a read start becomes reading and names the file', () => {
  const t = new PhaseTracker();
  const p = t.feed(ev('read', 'start', { target: 'src/app.js', toolUseId: 'a', ts: 2000 }));
  assert.equal(p.phase, 'reading');
  assert.equal(p.detail, 'src/app.js');
  assert.match(p.doing, /src\/app\.js/);
  assert.equal(p.since, 2000);
});

test('a command says what is running on your PC', () => {
  const t = new PhaseTracker();
  const p = t.feed(ev('shell', 'start', { target: 'npm test', toolUseId: 'a' }));
  assert.equal(p.phase, 'running');
  assert.match(p.waitFor, /your PC/);
  assert.match(p.doing, /npm test/);
});

test('every tool kind has its own phase', () => {
  const kinds = { read: 'reading', search: 'searching', edit: 'editing', write: 'editing', shell: 'running', web: 'web', agent: 'helper' };
  for (const [kind, phase] of Object.entries(kinds)) assert.equal(new PhaseTracker().feed(ev(kind, 'start', { target: 'x', toolUseId: 'a' })).phase, phase, kind);
});

test('an end with no open tool falls back to thinking, and an unknown id never throws', () => {
  const t = new PhaseTracker();
  assert.equal(t.feed(ev('read', 'end', { target: 'a.js', toolUseId: 'nope' })).phase, 'thinking');
  assert.doesNotThrow(() => t.feed(ev('shell', 'end', { toolUseId: 'zzz' })));
});

test('after a tool ends the model is thinking again (it reads the result)', () => {
  const t = new PhaseTracker();
  t.feed(ev('read', 'start', { toolUseId: 'a', target: 'x' }));
  assert.equal(t.feed(ev('read', 'end', { toolUseId: 'a', target: 'x' })).phase, 'thinking');
});

test('overlapping tools: ending the newest returns to the older one', () => {
  const t = new PhaseTracker();
  t.feed(ev('shell', 'start', { toolUseId: 'a', target: 'npm test' }));
  t.feed(ev('read', 'start', { toolUseId: 'b', target: 'x.js' }));
  const p = t.feed(ev('read', 'end', { toolUseId: 'b', target: 'x.js' }));
  assert.equal(p.phase, 'running');
  assert.equal(p.detail, 'npm test');
});

test('a helper keeps the phase until it ends', () => {
  const t = new PhaseTracker();
  t.feed(ev('agent', 'start', { toolUseId: 'h', target: 'look around' }));
  assert.equal(t.all()[0].phase, 'helper');
  assert.equal(t.feed(ev('agent', 'end', { toolUseId: 'h' })).phase, 'thinking');
});

test('a notification becomes waiting, and later activity clears it', () => {
  const t = new PhaseTracker();
  const w = t.feed(ev('notify', 'start', { text: 'Claude needs your permission to use Bash' }));
  assert.equal(w.phase, 'waiting');
  assert.match(w.doing, /permission/);
  assert.equal(t.feed(ev('read', 'start', { toolUseId: 'a', target: 'x' })).phase, 'reading');
});

test('typing in the dock terminal clears waiting and returns to the running tool', () => {
  const t = new PhaseTracker();
  t.feed({ ...ev('shell', 'start', { toolUseId: 'a', target: 'git push' }), dock: true });
  t.feed({ ...ev('notify', 'start', { text: 'needs permission' }), dock: true });
  const p = t.clearWaiting();
  assert.equal(p.length, 1);
  assert.equal(p[0].phase, 'running');
  assert.deepEqual(t.clearWaiting(), [], 'nothing left to clear');
});

test('done becomes done, and a new prompt starts over', () => {
  const t = new PhaseTracker();
  t.feed(ev('shell', 'start', { toolUseId: 'a', target: 'x' }));
  assert.equal(t.feed(ev('done', 'end')).phase, 'done');
  assert.equal(t.feed(ev('prompt', 'start')).phase, 'thinking');
  assert.equal(t.feed(ev('shell', 'end', { toolUseId: 'a', target: 'x' })), null, 'old tool is no longer open, so nothing changes');
  assert.equal(t.all()[0].phase, 'thinking');
});

test('two sessions keep separate phases', () => {
  const t = new PhaseTracker();
  t.feed({ ...ev('prompt', 'start'), session: 'A' });
  t.feed({ ...ev('shell', 'start', { toolUseId: 'x', target: 'make' }), session: 'B' });
  const byId = Object.fromEntries(t.all().map(p => [p.session, p.phase]));
  assert.deepEqual(byId, { A: 'thinking', B: 'running' });
});

test('an unchanged phase returns null; stuck and unknown kinds are ignored', () => {
  const t = new PhaseTracker();
  t.feed(ev('prompt', 'start'));
  assert.equal(t.feed(ev('prompt', 'start')), null);
  assert.equal(t.feed(ev('stuck', 'start')), null);
  assert.equal(t.feed(ev('mystery', 'start')), null);
  assert.equal(t.feed(null), null);
});

test('the dock flag travels with the phase', () => {
  const t = new PhaseTracker();
  assert.equal(t.feed({ ...ev('prompt', 'start'), dock: true }).dock, true);
  assert.equal(new PhaseTracker().feed({ ...ev('prompt', 'start'), dock: false }).dock, false);
});

test('the server pushes phase changes, sends phases in ready, and typing clears waiting', async () => {
  const { createDock } = await import('../server/index.mjs');
  const { default: http } = await import('node:http');
  const { default: os } = await import('node:os');
  const { WebSocket } = await import('ws');
  const dock = createDock({ port: 0, stateDir: os.tmpdir(), cwd: os.tmpdir(), command: process.execPath, args: ['-e', 'setInterval(()=>{},1000)'], writeRuntime: false });
  const { port } = await dock.start();
  const ws = new WebSocket(`ws://127.0.0.1:${port}/`, { headers: { Origin: `http://127.0.0.1:${port}` } });
  const got = [];
  ws.on('message', m => { const j = JSON.parse(m.toString()); if (j.t === 'phase') got.push(j.phase.phase); });
  await new Promise(r => ws.on('open', r));
  ws.send(JSON.stringify({ t: 'hello', token: dock.pageToken, cols: 80, rows: 24 }));
  await new Promise(r => setTimeout(r, 600));
  const post = body => new Promise(res => {
    const data = Buffer.from(JSON.stringify(body));
    const req = http.request({ host: '127.0.0.1', port, path: '/event', method: 'POST', headers: { 'content-length': data.length, 'x-claude-glass-token': dock.hookToken, 'x-claude-glass-session': dock.dockSession } }, r => { r.resume(); res(r.statusCode); });
    req.end(data);
  });
  const base = { session_id: 'abcdef123456', cwd: os.tmpdir() };
  await post({ hook_event_name: 'UserPromptSubmit', prompt: 'x', ...base });
  await post({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git push' }, tool_use_id: 't1', ...base });
  await post({ hook_event_name: 'Notification', message: 'needs permission', ...base });
  await new Promise(r => setTimeout(r, 200));
  assert.deepEqual(got, ['thinking', 'running', 'waiting']);
  ws.send(JSON.stringify({ t: 'in', d: String.fromCharCode(13) }));
  await new Promise(r => setTimeout(r, 300));
  assert.equal(got.at(-1), 'running', 'typing answered the permission');
  const ws2 = new WebSocket(`ws://127.0.0.1:${port}/`, { headers: { Origin: `http://127.0.0.1:${port}` } });
  const ready = new Promise(r => ws2.on('message', m => { const j = JSON.parse(m.toString()); if (j.t === 'ready') r(j); }));
  await new Promise(r => ws2.on('open', r));
  ws2.send(JSON.stringify({ t: 'hello', token: dock.pageToken, terminal: false }));
  const msg = await ready;
  assert.equal(msg.phases[0].phase, 'running');
  assert.ok(msg.phases[0].since > 0);
  ws.close(); ws2.close(); await dock.close();
});

test('the waiting line is a proper sentence even when the notification has no full stop', () => {
  const t = new PhaseTracker();
  const p = t.feed(ev('notify', 'start', { text: 'Claude needs your permission to use Bash' }));
  assert.match(p.doing, /use Bash\. Nothing happens until you answer\.$/);
  const q = new PhaseTracker().feed(ev('notify', 'start', { text: 'Already ends with a stop.' }));
  assert.match(q.doing, /a stop\. Nothing happens/);
});

test('a stray end event after done (a helper finishing late) does not reopen the turn', () => {
  const t = new PhaseTracker();
  t.feed(ev('prompt', 'start'));
  t.feed(ev('done', 'end'));
  assert.equal(t.feed(ev('agent', 'end')), null);
  assert.equal(t.all()[0].phase, 'done');
});

test('a stray end while waiting for the user does not clear the waiting', () => {
  const t = new PhaseTracker();
  t.feed(ev('notify', 'start', { text: 'needs permission' }));
  assert.equal(t.feed(ev('agent', 'end')), null);
  assert.equal(t.all()[0].phase, 'waiting');
});

test('other tools (MCP, skills) get their own phase, so they are not mistaken for the model thinking', () => {
  const t = new PhaseTracker();
  t.feed(ev('prompt', 'start'));
  const p = t.feed(ev('tool', 'start', { toolUseId: 'm', target: 'mcp__notion__search' }));
  assert.equal(p.phase, 'tool');
  assert.match(p.doing, /mcp__notion__search/);
  assert.equal(t.feed(ev('tool', 'end', { toolUseId: 'm', target: 'mcp__notion__search' })).phase, 'thinking');
});

test('the idle reminder after done is not a question, so it stays done', () => {
  const t = new PhaseTracker();
  t.feed(ev('prompt', 'start')); t.feed(ev('done', 'end'));
  assert.equal(t.feed(ev('notify', 'start', { text: 'Claude is waiting for your input' })), null);
  assert.equal(t.all()[0].phase, 'done');
});

test('answering returns to what was happening before the question, never to made-up thinking', () => {
  const a = new PhaseTracker();
  a.feed({ ...ev('prompt', 'start'), dock: true }); a.feed({ ...ev('done', 'end'), dock: true });
  a.feed({ ...ev('notify', 'start', { text: 'Claude needs your permission to use Bash' }), dock: true });
  assert.equal(a.all()[0].phase, 'waiting');
  assert.equal(a.clearWaiting()[0].phase, 'done');
  const b = new PhaseTracker();
  b.feed({ ...ev('prompt', 'start'), dock: true });
  b.feed({ ...ev('notify', 'start', { text: 'Claude needs your permission to use Bash' }), dock: true });
  assert.equal(b.clearWaiting()[0].phase, 'thinking');
});

test('only Enter, a number or a lone Esc counts as answering', () => {
  const ESC = String.fromCharCode(27);
  for (const d of [String.fromCharCode(13), String.fromCharCode(10), '1', '2', ESC, 'yes' + String.fromCharCode(13)]) assert.equal(isAnswer(d), true, JSON.stringify(d));
  for (const d of [ESC + '[A', ESC + '[B', ESC + '[I', ESC + '[O', 'a', 'y', ' ', '', undefined, 42]) assert.equal(isAnswer(d), false, JSON.stringify(d));
});

test('a helper-stop with no tool id does not remove a running helper', () => {
  const t = new PhaseTracker();
  t.feed(ev('agent', 'start', { toolUseId: 'A', target: 'a' }));
  t.feed(ev('agent', 'start', { toolUseId: 'B', target: 'b' }));
  assert.equal(t.feed(ev('agent', 'end')), null);
  const p = t.feed(ev('agent', 'end', { toolUseId: 'A' }));
  assert.equal(p, null, 'B is still running, so nothing changes');
  assert.equal(t.all()[0].phase, 'helper');
  assert.equal(t.all()[0].detail, 'b');
});

test('every phase carries a short plain-English meaning for the banner', () => {
  const t = (kind, extra = {}) => new PhaseTracker().feed({ kind, phase: 'start', session: 's', ts: 1, toolUseId: 'a', target: 'x', ...extra });
  const phases = {
    idle: t('session'), thinking: t('prompt'), reading: t('read'), searching: t('search'), editing: t('edit'),
    running: t('shell'), web: t('web'), helper: t('agent'), tool: t('tool'), waiting: t('notify', { text: 'needs permission' }),
  };
  const done = new PhaseTracker(); done.feed({ kind: 'prompt', phase: 'start', session: 's', ts: 1 });
  phases.done = done.feed({ kind: 'done', phase: 'end', session: 's', ts: 2 });
  const seen = new Set();
  for (const [name, p] of Object.entries(phases)) {
    assert.equal(p.phase, name);
    assert.equal(typeof p.means, 'string', name);
    assert.ok(p.means.length >= 15 && p.means.length <= 110, name + ': ' + p.means.length);
    seen.add(p.means);
  }
  assert.equal(seen.size, Object.keys(phases).length, 'each phase explains itself differently');
  assert.match(phases.thinking.means, /Anthropic/);
});

test('thinking remembers what started it: your prompt, or a tool result going back to the model', () => {
  const t = new PhaseTracker();
  assert.equal(t.feed(ev('prompt', 'start')).detail, 'prompt');
  t.feed(ev('read', 'start', { toolUseId: 'a', target: 'x' }));
  assert.equal(t.feed(ev('read', 'end', { toolUseId: 'a', target: 'x' })).detail, 'result');
});

test('answering a question after a prompt returns to thinking that still knows it began with the prompt', () => {
  const t = new PhaseTracker();
  t.feed({ ...ev('prompt', 'start'), dock: true });
  t.feed({ ...ev('notify', 'start', { text: 'Claude needs your permission to use Bash' }), dock: true });
  assert.equal(t.clearWaiting()[0].detail, 'prompt');
});

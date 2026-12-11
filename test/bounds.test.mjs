// Everything that grows with use has a ceiling, and hitting it never changes the numbers shown.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TokenMeter, MAX_REQUESTS } from '../server/meter.mjs';
import { PhaseTracker } from '../server/phase.mjs';
import { QuietList } from '../server/warn-rules.mjs';
import { createTranscriptReader } from '../server/usage.mjs';

test('a meter remembers at most MAX_REQUESTS ids, and the session totals stay exact past that', () => {
  const m = new TokenMeter();
  const n = MAX_REQUESTS + 1500;
  for (let i = 0; i < n; i++) m.request({ id: 'r' + i, input: 1, output: 2, cacheRead: 3, cacheWrite: 4, otherInput: 0, otherOutput: 0, helper: i % 10 === 0 }, 1000 + i);
  // A repeat of a recent id with bigger numbers replaces it instead of counting twice.
  m.request({ id: 'r' + (n - 1), input: 1, output: 5, cacheRead: 3, cacheWrite: 4, otherInput: 0, otherOutput: 0, helper: false }, 1000 + n);
  const s = m.snapshot(1000 + n).session;
  assert.equal(m.requests.size, MAX_REQUESTS);
  assert.equal(s.requests, n);
  assert.equal(s.input, n);
  assert.equal(s.output, n * 2 + 3);
  assert.equal(s.cacheRead, n * 3);
  assert.equal(s.helperOutput, Math.ceil(n / 10) * 2);
});

test('the phase tracker keeps only the most recently active sessions', () => {
  const t = new PhaseTracker();
  for (let i = 0; i < PhaseTracker.MAX_SESSIONS + 300; i++) t.feed({ session: 's' + i, kind: 'prompt', phase: 'start', ts: i });
  assert.equal(t.sessions.size, PhaseTracker.MAX_SESSIONS);
  assert.ok(t.sessions.has('s' + (PhaseTracker.MAX_SESSIONS + 299)), 'the newest is kept');
  assert.ok(!t.sessions.has('s0'), 'the oldest went');
});

test('dismissed warnings are capped, and a recent dismissal still holds', () => {
  const q = new QuietList();
  for (let i = 0; i < 2000; i++) q.dismiss({ key: 'loop:s|cmd' + i, rule: 'loop', level: 3 });
  assert.ok(q.dismissed.size <= 500);
  assert.equal(q.allows({ key: 'loop:s|cmd1999', rule: 'loop', level: 4 }), false);
});

test('the transcript reader forgets a closed tab\'s files and caps the ids it remembers', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-bounds-'));
  const dir = path.join(root, 'proj'); fs.mkdirSync(dir);
  const file = path.join(dir, 's.jsonl');
  const lines = [];
  for (let i = 0; i < 12_000; i++) lines.push(JSON.stringify({ type: 'assistant', timestamp: '2026-12-07T00:00:00Z', message: { id: 'msg_' + i, usage: { input_tokens: 1, output_tokens: 1 } } }));
  fs.writeFileSync(file, lines.join('\n') + '\n');
  let got = 0;
  const r = createTranscriptReader({ root, onRequest: () => { got += 1; } });
  r.add(file, 3);
  await r.poll();
  assert.equal(got, 12_000);
  assert.ok(r.stats().seen <= 10_000);
  r.forget(3);
  assert.equal(r.stats().files, 0);
  fs.rmSync(root, { recursive: true, force: true });
});

test('a page that reconnects gets at most the last 400,000 characters of a tab, ending with the newest output', async () => {
  const { createDock } = await import('../server/index.mjs');
  const { WebSocket } = await import('ws');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-tail-'));
  // 600,000 characters of output, then a marker.
  const script = 'const s="abcdefghij".repeat(100);let i=0;const t=setInterval(()=>{for(let k=0;k<20;k++)process.stdout.write(s);if(++i===30){clearInterval(t);process.stdout.write("END-MARK")}},5);setInterval(()=>{},1000)';
  const dock = createDock({ port: 0, stateDir: dir, command: process.execPath, args: ['-e', script], cwd: os.tmpdir(), projectsRoot: path.join(dir, 'p') });
  const { port } = await dock.start();
  const connect = () => { const ws = new WebSocket(`ws://127.0.0.1:${port}/`, { headers: { Origin: `http://127.0.0.1:${port}` } }); const got = []; ws.on('message', m => got.push(JSON.parse(m.toString()))); return new Promise(r => ws.on('open', () => r({ ws, got }))); };
  const a = await connect();
  a.ws.send(JSON.stringify({ t: 'hello', token: dock.pageToken, cols: 80, rows: 24 }));
  for (let i = 0; i < 200 && !(dock.bufferStats().tails >= 400_000); i++) await new Promise(r => setTimeout(r, 50));
  await new Promise(r => setTimeout(r, 500));
  a.ws.close(); await new Promise(r => setTimeout(r, 300));
  const b = await connect();
  b.ws.send(JSON.stringify({ t: 'hello', token: dock.pageToken, cols: 80, rows: 24 }));
  for (let i = 0; i < 100 && !b.got.some(f => f.t === 'term-resume'); i++) await new Promise(r => setTimeout(r, 50));
  const resume = b.got.find(f => f.t === 'term-resume');
  assert.ok(resume, 'the screen comes back');
  assert.ok(resume.d.length <= 400_000 && resume.d.length > 390_000, String(resume.d.length));
  assert.match(resume.d.slice(-200), /END-MARK/);
  assert.ok(dock.bufferStats().tails < 400_000 + 8192, 'the stored pieces stay near the cap');
  b.ws.close(); await dock.close(); fs.rmSync(dir, { recursive: true, force: true });
});

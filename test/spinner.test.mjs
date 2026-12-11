import test from 'node:test';
import assert from 'node:assert/strict';
import { createSpinnerParser } from '../server/spinner.mjs';

const ESC = String.fromCharCode(27);
// A parser with a fake clock and no throttle, collecting every emit.
function make(opts = {}) {
  const out = [];
  let t = 1000;
  const p = createSpinnerParser(s => out.push(s), { now: () => t, minGapMs: 0, ...opts });
  return { p, out, tick: ms => { t += ms; }, last: () => out.at(-1) };
}

test('parses the verb, seconds and tokens from a spinner line', () => {
  const { p, last } = make();
  p.push('* Pollinating… (2s · ↓ 25 tokens)');
  assert.equal(last().verb, 'Pollinating');
  assert.equal(last().seconds, 2);
  assert.equal(last().tokens, 25);
});

test('understands k for thousands', () => {
  const a = make(); a.p.push('✻ Zigzagging… (9s · ↓ 1.2k tokens)');
  assert.equal(a.last().tokens, 1200);
  const b = make(); b.p.push('✻ Zigzagging… (9s · ↓ 12.5k tokens)');
  assert.equal(b.last().tokens, 12500);
});

test('reads seconds before any token has arrived, and minutes', () => {
  const a = make(); a.p.push('✻ Flummoxing… (4s · esc to interrupt)');
  assert.equal(a.last().seconds, 4);
  assert.equal(a.last().tokens, null);
  const b = make(); b.p.push('✻ Flummoxing… (1m 12s · ↓ 3.4k tokens)');
  assert.equal(b.last().seconds, 72);
});

test('works when ANSI codes wrap the text', () => {
  const { p, last } = make();
  p.push(`${ESC}[2K${ESC}[38;5;174m✻ Flummoxing…${ESC}[0m ${ESC}[2m(12s · ↓ 1.2k tokens)${ESC}[0m`);
  assert.equal(last().verb, 'Flummoxing');
  assert.equal(last().seconds, 12);
  assert.equal(last().tokens, 1200);
});

test('works when a line is split across two chunks', () => {
  const { p, last } = make();
  p.push('✻ Zigzagging… (7s · ↓ 3');
  p.push('40 tokens)');
  assert.equal(last().seconds, 7);
  assert.equal(last().tokens, 340);
});

test('tokensChangedAt only moves when the token count changes', () => {
  const { p, last, tick } = make();
  p.push('✻ Thinking… (3s · ↓ 10 tokens)');
  const first = last().tokensChangedAt;
  tick(1000); p.push('✻ Thinking… (4s · ↓ 10 tokens)');
  assert.equal(last().seconds, 4);
  assert.equal(last().tokensChangedAt, first, 'same tokens, later time');
  tick(1000); p.push('✻ Thinking… (5s · ↓ 20 tokens)');
  assert.ok(last().tokensChangedAt > first);
});

test('ignores typed text that mentions tokens', () => {
  const { p, out } = make();
  p.push('how many tokens did that use');
  p.push('↓ tokens');
  p.push('> I think 5s is too long · really');
  assert.equal(out.length, 0);
});

test('never throws on garbage, binary, empty or non-string chunks', () => {
  const { p } = make();
  assert.doesNotThrow(() => {
    p.push(''); p.push(undefined); p.push(null); p.push(42);
    p.push(String.fromCharCode(...Array.from({ length: 600 }, (_, i) => (i * 37) % 256)));
    p.push(`${ESC}[`); p.push(`${ESC}]0;title`);
  });
});

test('throttles emits to minGapMs', () => {
  const out = [];
  let t = 1000;
  const p = createSpinnerParser(s => out.push(s), { now: () => t, minGapMs: 250 });
  p.push('✻ A… (1s · ↓ 1 tokens)');
  t += 100; p.push('✻ A… (1s · ↓ 2 tokens)');
  assert.equal(out.length, 1, 'second change inside the gap is held back');
  t += 300; p.push('✻ A… (2s · ↓ 3 tokens)');
  assert.equal(out.length, 2);
  assert.equal(out[1].tokens, 3);
});

test('the same stats are not emitted twice', () => {
  const { p, out } = make();
  p.push('✻ A… (1s · ↓ 1 tokens)');
  p.push('✻ A… (1s · ↓ 1 tokens)');
  assert.equal(out.length, 1);
});

test('the server turns a terminal spinner into spin messages', async () => {
  const { createDock } = await import('../server/index.mjs');
  const { default: os } = await import('node:os');
  const { WebSocket } = await import('ws');
  const script = 'setInterval(()=>console.log("\\u273b Pollinating\\u2026 (3s \\u00b7 \\u2193 120 tokens)"),150)';
  const dock = createDock({ port: 0, stateDir: os.tmpdir(), cwd: os.tmpdir(), command: process.execPath, args: ['-e', script], writeRuntime: false });
  const { port } = await dock.start();
  const ws = new WebSocket(`ws://127.0.0.1:${port}/`, { headers: { Origin: `http://127.0.0.1:${port}` } });
  const spin = new Promise(r => ws.on('message', m => { const j = JSON.parse(m.toString()); if (j.t === 'spin') r(j.stats); }));
  await new Promise(r => ws.on('open', r));
  ws.send(JSON.stringify({ t: 'hello', token: dock.pageToken, cols: 100, rows: 30 }));
  const stats = await Promise.race([spin, new Promise((_, rej) => setTimeout(() => rej(new Error('no spin message')), 8000))]);
  assert.equal(stats.tokens, 120);
  assert.equal(stats.seconds, 3);
  ws.close(); await dock.close();
});

test('stats from the previous turn never leak into a new spinner that has only a verb', () => {
  const { p, last } = make();
  p.push('✻ Pollinating… (12s · ↓ 1.2k tokens)');
  assert.equal(last().tokens, 1200);
  p.push('● Done.' + String.fromCharCode(13) + String.fromCharCode(10) + '> ');
  p.push('✶ Flummoxing… (esc to interrupt)');
  assert.equal(last().verb, 'Flummoxing');
  assert.equal(last().seconds, null);
  assert.equal(last().tokens, null);
});

test('an ANSI code split across two chunks does not invent numbers', () => {
  const ESC = String.fromCharCode(27);
  const { p, last } = make();
  p.push('✻ Pollinating… (' + ESC + '[38;5;2');
  p.push('46m5s · ↓ 25 tokens)');
  assert.equal(last().seconds, 5);
  assert.equal(last().tokens, 25);
});

test('firstTokenAt is when the first token arrived and does not move while tokens keep rising', () => {
  const { p, last, tick } = make();
  p.push('✻ Thinking… (1s · esc to interrupt)');
  assert.equal(last().firstTokenAt, 0, 'no token yet');
  tick(2000); p.push('✻ Thinking… (3s · ↓ 5 tokens)');
  const first = last().firstTokenAt;
  assert.ok(first > 0);
  tick(1500); p.push('✻ Thinking… (4s · ↓ 40 tokens)');
  assert.equal(last().firstTokenAt, first);
});

test('a new spinner resets firstTokenAt', () => {
  const { p, last, tick } = make();
  p.push('✻ A… (3s · ↓ 5 tokens)'); tick(500);
  p.push('✶ Flummoxing… (esc to interrupt)');
  assert.equal(last().firstTokenAt, 0);
});

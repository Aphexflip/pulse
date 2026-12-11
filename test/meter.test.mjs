// Token measurement, rate calculation, idle behaviour and missing telemetry.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { TokenMeter, deriveState } from '../server/meter.mjs';
import { createSpinnerParser } from '../server/spinner.mjs';

const T0 = 100_000;
function live() { const m = new TokenMeter(); m.setSource('terminal', T0); return m; }
/** Feeds `steps` samples, each `add` tokens, every `every` ms. Returns the rate seen after each one. */
function ramp(m, { from = 0, at = T0, add, every, steps }) {
  const rates = [];
  let v = from, t = at;
  m.sample(v, t);
  for (let i = 0; i < steps; i++) { v += add; t += every; m.sample(v, t); m.advance(t); rates.push(m.snapshot(t).live.rate); }
  return { v, t, rates };
}

test('a steady counter gives the true rate', () => {
  const m = live();
  const { t } = ramp(m, { add: 25, every: 250, steps: 24 });
  assert.ok(Math.abs(m.snapshot(t).live.rate - 100) <= 5, `rate ${m.snapshot(t).live.rate}`);
});

test('the 100-token steps shown above 999 do not turn into spikes', () => {
  const m = live();
  const { rates } = ramp(m, { from: 1000, add: 100, every: 1000, steps: 10 });
  for (const r of rates.slice(2)) assert.ok(r >= 85 && r <= 115, `rate ${r}`);
  assert.ok(m.snapshot(T0 + 10_000).live.peak <= 115);
});

test('a catch-up jump is counted but never shown as generation speed', () => {
  const m = live();
  const a = ramp(m, { add: 25, every: 250, steps: 12 });       // 100 tok/s up to 300
  m.sample(a.v + 550, a.t + 117); m.advance(a.t + 117);        // seen for real: +550 in 117 ms
  const s = m.snapshot(a.t + 117).live;
  assert.ok(s.rate <= 120, `rate ${s.rate}`);
  assert.ok(s.peak <= 120, `peak ${s.peak}`);
  assert.equal(s.turn, 850);
  assert.equal(s.turnCorrected, 550);
});

test('after the counter stops, the rate decays smoothly to zero', () => {
  const m = live();
  const { t } = ramp(m, { add: 25, every: 250, steps: 12 });
  const seen = [100, 500, 1000, 1500, 2000, 2500, 3100, 10_000].map(d => m.snapshot(t + d).live.rate);
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i] <= seen[i - 1], `rose: ${seen}`);
  assert.ok(seen[0] > 80, `dropped too fast: ${seen}`);
  assert.equal(seen.at(-2), 0);
  assert.equal(seen.at(-1), 0);
});

test('a single sample is a baseline, not a burst', () => {
  const m = live();
  m.sample(2500, T0 + 100);
  const s = m.snapshot(T0 + 200).live;
  assert.equal(s.rate, 0);
  assert.equal(s.peak, null);
  assert.equal(s.avg, null);
});

test('a counter that goes backwards or disappears starts a new baseline', () => {
  const m = live();
  ramp(m, { add: 25, every: 250, steps: 8 });
  m.sample(null, T0 + 3000);
  m.sample(900, T0 + 3100);
  assert.ok(m.snapshot(T0 + 3150).live.peak <= 105);
  m.sample(5, T0 + 3200);
  assert.equal(m.snapshot(T0 + 3200).live.turn, 5);
});

test('the average only covers time spent generating', () => {
  const m = live();
  const a = ramp(m, { add: 25, every: 250, steps: 12 });
  const b = ramp(m, { from: a.v, at: a.t + 30_000, add: 25, every: 250, steps: 12 });
  const avg = m.snapshot(b.t).live.avg;
  assert.ok(Math.abs(avg - 100) <= 3, `avg ${avg}`);
});

test('a new prompt resets the turn count but keeps the session peak', () => {
  const m = live();
  ramp(m, { add: 50, every: 250, steps: 12 });
  const peak = m.snapshot(T0 + 3000).live.peak;
  m.setPhase('thinking', T0 + 20_000, { newTurn: true });
  assert.equal(m.snapshot(T0 + 20_000).live.turn, null);
  assert.equal(m.snapshot(T0 + 20_000).live.peak, peak);
});

test('no source: everything live is unavailable, never zero', () => {
  const m = new TokenMeter();
  const s = m.snapshot(T0);
  assert.equal(s.state, 'unavailable');
  assert.equal(s.live.status, 'off');
  for (const k of ['rate', 'peak', 'avg', 'turn']) assert.equal(s.live[k], null, k);
  assert.equal(s.last, null);
  assert.equal(s.session, null);
  assert.equal(s.limits, null);
  assert.equal(s.context, null);
});

test('before the first reading the rate is unknown, not zero', () => {
  const m = live();
  const s = m.snapshot(T0 + 500);
  assert.equal(s.live.status, 'none-yet');
  assert.equal(s.live.rate, null);
  assert.equal(s.state, 'idle');
});

test('thinking with no readable counter for 8 s is reported as lost telemetry', () => {
  const m = live();
  m.setPhase('thinking', T0, { newTurn: true });
  assert.equal(m.snapshot(T0 + 5000).state, 'waiting-model');
  const s = m.snapshot(T0 + 8500);
  assert.equal(s.live.status, 'lost');
  assert.equal(s.live.rate, null);
  assert.equal(s.state, 'unavailable');
});

test('a recording without token data says so while still showing activity', () => {
  const m = new TokenMeter();
  m.setSource('replay', T0, { noTokens: true });
  m.setPhase('running', T0 + 10);
  const s = m.snapshot(T0 + 20);
  assert.equal(s.state, 'command');
  assert.equal(s.live.status, 'off');
  assert.match(s.live.reason, /no token data/i);
});

test('losing the terminal turns the needle off but keeps measured totals', () => {
  const m = live();
  m.request({ id: 'a', input: 2, output: 100, cacheRead: 10, cacheWrite: 5 }, T0);
  m.setSource(null, T0 + 1000);
  const s = m.snapshot(T0 + 1000);
  assert.equal(s.state, 'unavailable');
  assert.equal(s.live.rate, null);
  assert.equal(s.session.output, 100);
});

test('each activity has its own gauge state', () => {
  const base = { source: 'terminal', status: 'ok', rate: 0, sinceChange: 60_000 };
  const expect = { idle: 'idle', done: 'idle', thinking: 'waiting-model', reading: 'tool', searching: 'tool', editing: 'tool', web: 'tool', helper: 'tool', tool: 'tool', running: 'command', waiting: 'input' };
  for (const [phase, state] of Object.entries(expect)) assert.equal(deriveState({ ...base, phase }), state, phase);
  assert.equal(deriveState({ ...base, phase: 'thinking', rate: 40, sinceChange: 100 }), 'generating');
  assert.equal(deriveState({ ...base, phase: null, rate: 40, sinceChange: 100 }), 'generating');
  assert.equal(deriveState({ ...base, phase: 'running', rate: 40, sinceChange: 2000 }), 'command');
  assert.equal(deriveState({ ...base, phase: 'waiting', rate: 40, sinceChange: 100 }), 'input');
  assert.equal(deriveState({ ...base, source: null, phase: 'running' }), 'unavailable');
});

test('when the turn is done the rate is zero at once', () => {
  const m = live();
  const { t } = ramp(m, { add: 25, every: 250, steps: 8 });
  m.setPhase('done', t + 10);
  assert.equal(m.snapshot(t + 20).live.rate, 0);
});

test('requests are measured once per message id, keeping the largest values', () => {
  const m = live();
  m.request({ id: 'a', input: 2, output: 8, cacheRead: 100, cacheWrite: 50 }, T0);
  m.request({ id: 'a', input: 2, output: 1990, cacheRead: 100, cacheWrite: 50 }, T0 + 100);
  m.request({ id: 'b', input: 3, output: 543, cacheRead: 200, cacheWrite: 10, helper: true }, T0 + 200);
  const s = m.snapshot(T0 + 300);
  assert.deepEqual(s.session, { requests: 2, input: 5, output: 2533, cacheRead: 300, cacheWrite: 60, helperOutput: 543, otherInput: 0, otherOutput: 0 });
  assert.equal(s.last.output, 1990, 'the helper request does not replace the main one');
});

test('the scope has one point every 250 ms, with gaps (not zeros) where there is no reading', () => {
  const m = live();
  m.advance(T0 + 1000);
  const first = m.history();
  assert.ok(first.length >= 4);
  assert.ok(first.every(p => p[1] === null));
  ramp(m, { at: T0 + 1000, add: 25, every: 250, steps: 8 });
  const pts = m.history();
  for (let i = 1; i < pts.length; i++) assert.equal(pts[i][0] - pts[i - 1][0], 250);
  assert.ok(pts.at(-1)[1] > 80);
});

test('the scope never holds more than 60 seconds, and a long jump stays cheap', () => {
  const m = live();
  m.advance(T0 + 10 * 3600_000);
  assert.ok(m.history().length <= 241);
  assert.ok(m.history()[0][0] >= T0 + 10 * 3600_000 - 60_000);
});

test('the same samples always give the same readings, however often they are looked at', () => {
  const run = every => {
    const m = live();
    for (let i = 0; i <= 40; i++) {
      const t = T0 + i * 230;
      m.advance(t); m.sample(i * 23, t);
      if (every) for (let k = 1; k < 4; k++) m.advance(t + k * 50);
    }
    m.advance(T0 + 12_000);
    return JSON.stringify([m.history(), m.snapshot(T0 + 12_000)]);
  };
  assert.equal(run(false), run(true));
});

// ---- replaying the spinner lines of two real Claude Code 2.1.332 runs ----
function playFixture(name) {
  const rows = JSON.parse(fs.readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url)));
  const m = live();
  let clock = 0;
  const p = createSpinnerParser(s => { m.advance(s.at); m.sample(s.tokens, s.at); }, { now: () => clock, minGapMs: 0 });
  for (const [at, line] of rows) { clock = T0 + at; p.push(line + '\n'); }
  m.advance(clock);
  return { m, end: clock, rates: m.history().map(x => x[1]).filter(x => x !== null) };
}

test('real run, text only: a believable trace ending on the spinner\'s final count', () => {
  const { m, end, rates } = playFixture('real-turn-text');
  const s = m.snapshot(end).live;
  assert.equal(s.turn, 1100);
  assert.ok(s.avg > 70 && s.avg < 160, `avg ${s.avg}`);
  assert.ok(Math.max(...rates) < 250, `max ${Math.max(...rates)}`);
});

test('real run with a tool call: the two catch-up jumps do not become spikes', () => {
  const { m, end, rates } = playFixture('real-turn-tool');
  const s = m.snapshot(end).live;
  assert.equal(s.turn, 2500, 'matches the measured 1990 + 543 to the spinner\'s precision');
  assert.ok(s.turnCorrected >= 1000, `corrected ${s.turnCorrected}`);
  assert.ok(s.peak < 450, `peak ${s.peak}`);
  assert.ok(Math.max(...rates) < 450, `max ${Math.max(...rates)}`);
});

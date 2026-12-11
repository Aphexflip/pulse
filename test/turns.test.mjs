import test from 'node:test';
import assert from 'node:assert/strict';
import { TurnLedger } from '../server/turns.mjs';
import { TokenMeter } from '../server/meter.mjs';
import { narrate } from '../server/narrate.mjs';

const rec = (id, output, helper = false) => ({ id, input: 1, output, cacheRead: 2, cacheWrite: 3, otherInput: 0, otherOutput: 0, helper });

test('records are grouped by request; repeats and late arrivals land in the right one', () => {
  const L = new TurnLedger();
  L.add(rec('early', 9), 50); // before any request: in no turn
  L.start(100); L.start(200);
  L.add(rec('a', 5), 210); L.add(rec('a', 8), 215); // a repeat: the largest value wins
  L.add(rec('late', 4), 150); // arrives late: belongs to the first request
  L.add(rec('h', 10, true), 220);
  assert.deepEqual(L.list().map(t => [t.calls, t.output, t.helper]), [[2, 8, 16], [1, 4, 0]]);
  assert.deepEqual(L.list()[0], { startedAt: 200, calls: 2, input: 1, output: 8, cacheRead: 2, cacheWrite: 3, helper: 16, other: 0 });
});

test('other-model tokens are kept apart, and only 30 requests are kept', () => {
  const L = new TurnLedger();
  L.start(1); L.add({ ...rec('x', 1), otherInput: 7, otherOutput: 5 }, 2);
  assert.equal(L.list()[0].other, 12);
  for (let i = 0; i < 40; i++) L.start(100 + i);
  assert.equal(L.list(100).length, 30);
  assert.equal(L.list().length, 10);
});

test('the meter reports turns and when its readings arrived', () => {
  const m = new TokenMeter();
  m.turnStart(1000);
  m.request(rec('a', 5), 1500, { at: 1400 });
  m.request(rec('b', 6), 1600); // no time of its own, as in a recording: the arrival time is used
  m.request(rec('h', 6, true), 1900, { at: 1900 });
  m.setLimits({ limits: null, context: { pct: 40 } }, 2000, { fresh: false });
  m.memoryReset(2100);
  const s = m.snapshot(2200);
  assert.equal(s.turns[0].calls, 3);
  assert.equal(s.lastRequestAt, 1600);
  assert.equal(s.contextAt, 2000);
  assert.equal(s.memoryResetAt, 2100);
});

test('a clear or compact is marked as a memory reset', () => {
  const start = source => narrate({ hook_event_name: 'SessionStart', source });
  assert.deepEqual(['clear', 'compact', 'startup'].map(s => start(s).memoryReset), [true, true, false]);
  assert.equal(start('compact').cleared, false);
});

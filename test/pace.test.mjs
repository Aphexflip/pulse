import test from 'node:test';
import assert from 'node:assert/strict';
import { PaceTracker } from '../server/pace.mjs';

const MIN = 60_000, T0 = 1_800_000_000_000;
const reset = mins => (T0 + mins * MIN) / 1000;
const feed = (p, list, resetsAt) => { for (const [m, pct] of list) p.add({ pct, resetsAt }, T0 + m * MIN); };

test('no reading gives nothing, and one reading is still collecting', () => {
  const p = new PaceTracker();
  assert.equal(p.read(T0), null);
  feed(p, [[0, 10]], reset(200));
  assert.deepEqual(p.read(T0 + MIN), { status: 'collecting', perHour: null, runsOutAt: null });
});

test('a short span or a one point change is not enough', () => {
  const p = new PaceTracker();
  feed(p, [[0, 10], [2, 14]], reset(200));
  assert.equal(p.read(T0 + 2 * MIN).status, 'collecting');
  const q = new PaceTracker();
  feed(q, [[0, 10], [8, 11]], reset(200));
  assert.equal(q.read(T0 + 8 * MIN).status, 'collecting');
});

test('pace that lasts until the reset is on track', () => {
  const p = new PaceTracker();
  feed(p, [[0, 10], [30, 16]], reset(240));
  const r = p.read(T0 + 30 * MIN);
  assert.equal(r.status, 'on-track');
  assert.equal(r.perHour, 12);
});

test('pace that reaches 100 percent before the reset says when', () => {
  const p = new PaceTracker();
  feed(p, [[0, 40], [30, 60]], reset(240));
  const r = p.read(T0 + 30 * MIN);
  assert.equal(r.status, 'run-out');
  assert.equal(r.perHour, 40);
  assert.equal(r.runsOutAt, T0 + 90 * MIN);
});

test('only the last hour counts', () => {
  const p = new PaceTracker();
  feed(p, [[0, 0], [10, 50], [80, 55]], reset(300));
  const r = p.read(T0 + 80 * MIN);
  assert.equal(r.perHour, 5);
});

test('a quiet quarter hour with no change reads as steady', () => {
  const p = new PaceTracker();
  feed(p, [[0, 20], [20, 20]], reset(200));
  assert.deepEqual(p.read(T0 + 20 * MIN), { status: 'flat', perHour: 0, runsOutAt: null });
});

test('a new window starts over, and a passed reset is called stale', () => {
  const p = new PaceTracker();
  feed(p, [[0, 80], [30, 90]], reset(40));
  assert.equal(p.read(T0 + 41 * MIN).status, 'stale');
  p.add({ pct: 2, resetsAt: reset(340) }, T0 + 45 * MIN);
  assert.equal(p.read(T0 + 45 * MIN).status, 'collecting');
});

test('100 percent is the limit', () => {
  const p = new PaceTracker();
  feed(p, [[0, 100]], reset(200));
  assert.equal(p.read(T0).status, 'full');
});

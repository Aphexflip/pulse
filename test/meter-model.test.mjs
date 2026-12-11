import test from 'node:test';
import assert from 'node:assert/strict';
await import('../web/meter-model.js');
const M = globalThis.ClaudeGlassMeterModel;

test('no reading parks the needle below zero, so it never looks like 0 tok/s', () => {
  assert.equal(M.angleFor(null), M.ANGLE_PARK);
  assert.equal(M.angleFor(undefined), M.ANGLE_PARK);
  assert.equal(M.angleFor(0), M.ANGLE_ZERO);
  assert.ok(M.ANGLE_PARK > M.ANGLE_ZERO);
});

test('the dial rises with the rate and pins at its end', () => {
  const angles = [0, 10, 25, 50, 100, 200, 300].map(M.angleFor);
  for (let i = 1; i < angles.length; i++) assert.ok(angles[i] < angles[i - 1]);
  assert.equal(M.angleFor(5000), M.ANGLE_FULL);
  assert.ok(M.fraction(25) > 0.25, 'slow generation is still plainly visible');
});

test('the needle jumps on a burst, falls gently, and never overshoots', () => {
  const up = M.ease(0, 1, 0.2), down = 1 - M.ease(1, 0, 0.2);
  assert.ok(up > 0.7, `attack ${up}`);
  assert.ok(down < 0.3, `release ${down}`);
  let p = 0;
  for (let i = 0; i < 400; i++) { const n = M.ease(p, 0.5, 0.033); assert.ok(n >= p && n <= 0.5); p = n; }
  assert.equal(p, 0.5, 'it settles exactly, so drawing can stop');
});

test('missing values show a dash and estimates are always marked', () => {
  assert.equal(M.fmt(null), '—');
  assert.equal(M.fmt(0), '0');
  assert.equal(M.fmt(34746), '34,746');
  assert.equal(M.fmt(250_000), '250k');
  assert.equal(M.fmt(1_284_000), '1.28M');
  assert.equal(M.est(null), '—');
  assert.equal(M.est(112), '≈112');
  assert.equal(M.turnText(1100), '≈1.1k');
  assert.equal(M.turnText(null), '—');
});

test('clicks follow the rate and stay silent when nothing is arriving', () => {
  assert.equal(M.clicksPerSecond(null), 0);
  assert.equal(M.clicksPerSecond(0), 0);
  assert.ok(M.clicksPerSecond(150) > M.clicksPerSecond(20));
  assert.equal(M.clicksPerSecond(1e6), 30);
});

test('Geiger pulses are irregular, average the click rate and never happen without tokens', () => {
  let seed = 1;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (const none of [null, undefined, 0]) assert.equal(M.pulseCount(none, 0.1, () => 0.999999), 0);
  const counts = Array.from({ length: 5000 }, () => M.pulseCount(80, 0.1, random));
  const mean = counts.reduce((a, b) => a + b) / counts.length;
  assert.ok(Math.abs(mean - M.clicksPerSecond(80) * 0.1) < 0.08, `mean ${mean}`);
  assert.ok(new Set(counts).size > 2, 'spacing is irregular, like a counter');
});

test('the scope keeps 60 seconds and starts over if the timeline goes back', () => {
  const a = M.mergePoints([[0, 1, 'idle']], [[61_000, 2, 'idle']], 61_000);
  assert.deepEqual(a.map(p => p[0]), [61_000]);
  assert.deepEqual(M.mergePoints([[500, 1, 'idle']], [[100, 2, 'idle']], 100).map(p => p[0]), [100]);
  const overlap = M.mergePoints([[250, 1, 'idle'], [500, 2, 'idle']], [[500, 2, 'idle'], [750, 3, 'idle']], 750);
  assert.deepEqual(overlap.map(p => p[0]), [250, 500, 750], 'points seen twice do not wipe the trace');
});

test('every gauge state has its own word and colour', () => {
  const list = Object.values(M.STATES);
  assert.equal(new Set(list.map(s => s.label)).size, 7);
  assert.equal(new Set(list.map(s => s.color)).size, 7);
  assert.equal(M.stateInfo('nonsense').label, 'NO TELEMETRY');
});

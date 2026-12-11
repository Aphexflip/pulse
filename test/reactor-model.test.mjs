import test from 'node:test';
import assert from 'node:assert/strict';
import '../web/reactor-model.js';

const R = globalThis.ReactorModel;
const view = { yaw: 0.35, pitch: 0.36, zoom: 1 }, box = { w: 1100, h: 420 };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`);

test('an orb dragged to a screen point lands there and keeps its depth', () => {
  const from = R.project([250, -90, -170], view, box);
  const moved = R.unproject(from.x - 120, from.y + 60, from.depth, view, box);
  const to = R.project(moved, view, box);
  near(to.x, from.x - 120); near(to.y, from.y + 60); near(to.depth, from.depth);
});

test('hit test picks the front orb, and nothing on empty space', () => {
  const nodes = { back: { p: [0, 0, 200], r: 40 }, front: { p: [0, 0, -200], r: 40 } };
  const flat = { yaw: 0, pitch: 0, zoom: 1 };
  const at = R.project(nodes.front.p, flat, box);
  assert.equal(R.hit(at.x, at.y, nodes, flat, box).key, 'front');
  assert.equal(R.hit(5, 5, nodes, flat, box), null);
});

test('a saved layout is used only where it is valid', () => {
  const l = R.readLayout(JSON.stringify({ p: { files: [1, 2, 3], term: [1, null, 3], nope: [1, 2, 3] }, yaw: 2, pitch: 99, zoom: 'x', arranged: true }));
  assert.deepEqual(l.p, { files: [1, 2, 3] });
  assert.equal(l.yaw, 2);
  assert.equal(l.pitch, R.PITCH[1]);
  assert.equal(l.zoom, 1);
  assert.equal(l.arranged, true);
  for (const bad of [null, '', '{broken', '5', 'null']) assert.deepEqual(R.readLayout(bad), { p: {}, ...R.VIEW, arranged: false });
});

test('counters: uses count trips to a place, failures count red trips back', () => {
  const c = R.counter();
  c.add({ from: 'claude', to: 'term', color: '#e0243f' });
  c.add({ from: 'term', to: 'claude', color: R.FAIL });
  c.add({ from: 'claude', to: 'you', color: '#5fbf7a' });
  c.add({ from: 'cloud', to: 'claude', color: '#b48cff', quiet: true });
  assert.deepEqual(c.get('term'), { uses: 1, fails: 1 });
  assert.deepEqual(c.get('you'), { uses: 0, fails: 0 });
  c.reset();
  assert.deepEqual(c.get('term'), { uses: 0, fails: 0 });
});

test('the failure colour matches the one the events use', async () => {
  await import('../web/map-model.js');
  assert.equal(R.FAIL, globalThis.ClaudeGlassMap.COLORS.red);
});

test('stack orbs get their own places', () => {
  const spots = [0, 1, 2, 3].map(i => R.stackSpot(i).join());
  assert.equal(new Set(spots).size, 4);
});

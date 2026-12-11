import test from 'node:test';
import assert from 'node:assert/strict';
await import('../web/map-model.js');
const { eventToPackets, enqueueBounded, awaitingInput, COLORS, stackIcon } = globalThis.ClaudeGlassMap;

const one = ev => { const p = eventToPackets(ev); assert.equal(p.length, 1, JSON.stringify(ev)); return p[0]; };
const shape = p => [p.from, p.to, p.color];

test('a prompt flies from you to claude in gold', () => {
  assert.deepEqual(shape(one({ kind: 'prompt', phase: 'start', text: 'You asked: “x”' })), ['you', 'claude', COLORS.gold]);
});
test('reading: out to files blue, back blue; the label is the file', () => {
  const s = one({ kind: 'read', phase: 'start', target: 'src/a.js' });
  assert.deepEqual(shape(s), ['claude', 'files', COLORS.blue]); assert.equal(s.label, 'src/a.js');
  assert.deepEqual(shape(one({ kind: 'read', phase: 'end', target: 'src/a.js' })), ['files', 'claude', COLORS.blue]);
});
test('searching is a blue trip to files', () => {
  assert.deepEqual(shape(one({ kind: 'search', phase: 'start', target: 'TODO' })), ['claude', 'files', COLORS.blue]);
});
test('editing and writing are gold trips to files', () => {
  assert.deepEqual(shape(one({ kind: 'edit', phase: 'start', target: 'a.js' })), ['claude', 'files', COLORS.gold]);
  assert.deepEqual(shape(one({ kind: 'write', phase: 'start', target: 'b.js' })), ['claude', 'files', COLORS.gold]);
});
test('a command goes out crimson and comes back green or red', () => {
  const s = one({ kind: 'shell', phase: 'start', target: 'npm test' });
  assert.deepEqual(shape(s), ['claude', 'term', COLORS.crimson]); assert.equal(s.label, 'npm test');
  assert.deepEqual(shape(one({ kind: 'shell', phase: 'end', failed: false, target: 'npm test' })), ['term', 'claude', COLORS.green]);
  assert.deepEqual(shape(one({ kind: 'shell', phase: 'end', failed: true, target: 'npm test' })), ['term', 'claude', COLORS.red]);
});
test('a failed read comes back red from files', () => {
  assert.deepEqual(shape(one({ kind: 'read', phase: 'end', failed: true, target: 'x' })), ['files', 'claude', COLORS.red]);
});
test('web lookups go to the web node', () => {
  assert.deepEqual(shape(one({ kind: 'web', phase: 'start', target: 'https://x.dev' })), ['claude', 'web', COLORS.blue]);
});
test('a helper (agent) is a gold trip to the helper node', () => {
  assert.deepEqual(shape(one({ kind: 'agent', phase: 'start', target: 'look around' })), ['claude', 'helper', COLORS.gold]);
});
test('done flies back to you in green', () => {
  assert.deepEqual(shape(one({ kind: 'done', phase: 'end' })), ['claude', 'you', COLORS.green]);
});
test('events with nothing to draw return no packets', () => {
  for (const ev of [{ kind: 'stuck', phase: 'start' }, { kind: 'plan', phase: 'start' }, { kind: 'tool', phase: 'start', target: 'X' }, { kind: 'session', phase: 'start' }]) assert.deepEqual(eventToPackets(ev), []);
});
test('an end event with no start still maps, and bad input does not throw', () => {
  assert.equal(eventToPackets({ kind: 'read', phase: 'end', target: 'a.js' }).length, 1);
  assert.deepEqual(eventToPackets(null), []);
  assert.deepEqual(eventToPackets({}), []);
});
const pk = (label, color = COLORS.blue, to = 'files') => ({ from: 'claude', to, color, label });
test('enqueueBounded keeps small batches as they are', () => {
  let q = [];
  for (let i = 0; i < 5; i++) q = enqueueBounded(q, [pk('f' + i)]);
  assert.deepEqual(q.map(p => p.label), ['f0', 'f1', 'f2', 'f3', 'f4']);
});
test('a live burst arriving one event at a time stays at 12, keeps the newest, keeps failures and done, and counts what it folded', () => {
  let q = [];
  for (let i = 0; i < 200; i++) q = enqueueBounded(q, [pk('f' + i)]);
  q = enqueueBounded(q, [pk('boom', COLORS.red, 'claude')]);
  q = enqueueBounded(q, [{ from: 'claude', to: 'you', color: COLORS.green, label: '' }]);
  assert.ok(q.length <= 12, 'length ' + q.length);
  const labels = q.map(p => p.label);
  assert.ok(labels.includes('f199'), 'newest read kept');
  assert.ok(!labels.includes('f0'), 'oldest read dropped');
  assert.ok(q.some(p => p.color === COLORS.red), 'failure kept');
  assert.ok(q.some(p => p.to === 'you'), 'done kept');
  const summary = q.find(p => p.summary);
  assert.equal(summary.count, 202 - (q.length - 1));
  assert.equal(summary.label, '+' + summary.count + ' more');
});
test('an interrupted command comes back gold, not red', () => {
  const p = eventToPackets({ kind: 'shell', phase: 'end', failed: false, interrupted: true, target: 'npm test' });
  assert.equal(p.length, 1);
  assert.equal(p[0].color, COLORS.gold);
});
test('awaitingInput turns on for a notification and off for later activity', () => {
  let s = false;
  s = awaitingInput(s, { kind: 'notify', phase: 'start' }); assert.equal(s, true);
  s = awaitingInput(s, { kind: 'read', phase: 'end' }); assert.equal(s, true, 'a late end event does not clear it');
  s = awaitingInput(s, { kind: 'read', phase: 'start' }); assert.equal(s, false);
  s = awaitingInput(true, { kind: 'prompt', phase: 'start' }); assert.equal(s, false);
  s = awaitingInput(true, { kind: 'done', phase: 'end' }); assert.equal(s, false);
});
test('stackIcon knows common stack ids and falls back for unknown ones', () => {
  assert.equal(stackIcon('cloudflare'), 'cloud');
  assert.equal(typeof stackIcon('something-new'), 'string');
});

import test from 'node:test';
import assert from 'node:assert/strict';
await import('../web/cat-model.js');
const { react, shouldNap, nextIdle, themeFor, THEME_KEYS, NAP_AFTER_MS, IDLE_ACTS } = globalThis.ClaudeGlassCat;

test('a real step gives one prey, a failure gives trouble, nothing else does', () => {
  assert.deepEqual(react({ kind: 'read', phase: 'start' }, false), { busy: true, prey: true });
  assert.deepEqual(react({ kind: 'read', phase: 'end' }, true), { busy: true });
  assert.deepEqual(react({ kind: 'shell', phase: 'end', failed: true }, true), { busy: true, trouble: true });
  assert.deepEqual(react({ kind: 'session', phase: 'start' }, false), { busy: false });
  assert.deepEqual(react(null, false), { busy: false });
});

test('needing you freezes the cat, finishing ends the hunt', () => {
  assert.equal(react({ kind: 'notify', phase: 'start' }, true).freeze, true);
  assert.deepEqual(react({ kind: 'done', phase: 'end' }, true), { busy: false, cheer: true });
  assert.deepEqual(react({ kind: 'prompt', phase: 'start' }, false), { busy: true });
});

test('the cat naps only when Claude is idle and you have been away', () => {
  assert.equal(shouldNap(false, NAP_AFTER_MS), true);
  assert.equal(shouldNap(false, NAP_AFTER_MS - 1), false);
  assert.equal(shouldNap(true, NAP_AFTER_MS * 5), false);
});

test('idle acts never repeat the last one, and a session keeps its theme', () => {
  for (const last of IDLE_ACTS) for (const roll of [0, 0.5, 0.999]) assert.notEqual(nextIdle(last, roll), last);
  assert.equal(themeFor('abc'), themeFor('abc'));
  assert.ok(THEME_KEYS.length >= 5);
});

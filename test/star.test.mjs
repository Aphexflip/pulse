import test from 'node:test';
import assert from 'node:assert/strict';
import '../web/star-model.js';

const { counts, shouldShow, AFTER, URL } = globalThis.PulseStar;
const done = { kind: 'done', dock: true };

test('only finished replies from this window, live, are counted', () => {
  assert.equal(counts(done), true);
  assert.equal(counts(done, { replay: true }), false, 'a reconnect backlog is not counted again');
  assert.equal(counts({ kind: 'done', dock: false }), false, 'another window');
  assert.equal(counts({ kind: 'read', dock: true }), false);
});

test('asks once, after the third reply, and never in a recorded session', () => {
  assert.equal(AFTER, 3);
  assert.equal(shouldShow({ finished: 2, stored: null, recorded: false }), false);
  assert.equal(shouldShow({ finished: 3, stored: null, recorded: false }), true);
  assert.equal(shouldShow({ finished: 9, stored: 'asked', recorded: false }), false, 'never again once asked');
  assert.equal(shouldShow({ finished: 3, stored: null, recorded: true }), false, 'replays and demos never ask');
  assert.equal(URL, 'https://github.com/Aphexflip/pulse');
});

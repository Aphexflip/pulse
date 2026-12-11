import test from 'node:test';
import assert from 'node:assert/strict';
import '../web/warn-model.js';

const M = globalThis.WarnModel;

test('text put in the box can never submit itself', () => {
  assert.equal(M.boxText('/clear', true), '/clear');
  assert.equal(M.boxText('a\r\nb\r', true), '\x1b[200~a\nb\x1b[201~');
  assert.equal(M.boxText('a\r\nb\r', false), 'a b');
  assert.equal(M.boxText('x\x1b[201~\x03y', true), 'x[201~y');
  for (const bracketed of [true, false]) assert.doesNotMatch(M.boxText('one\rtwo\nthree\n', bracketed), /\r|\n$/);
});

test('the pace lines say the gap and the target', () => {
  assert.deepEqual(M.paceLines({ gapMs: 72 * 60000, targetPerHour: 19 }), ['About 1h 12m without usage before it resets.', 'Stay under about 19% an hour to make it.']);
});

test('every red rule has its own words, and only the ones about a sent request say it has gone', () => {
  const copies = ['memory', 'limit', 'repeat', 'loop'].map(rule => M.copy({ rule }));
  assert.equal(new Set(copies.map(c => c.headline)).size, 4);
  assert.ok(copies.every(c => c.kicker && c.headline && c.action && c.note));
  assert.deepEqual(copies.map(c => /already gone/.test(c.note)), [true, true, true, false]);
  assert.match(copies[3].note, /Esc/);
});

test('trial lines read as plain words', () => {
  assert.equal(M.entryText({ kind: 'would-warn', rule: 'limit', pct: 95 }), 'Would have warned: plan limit (95%)');
  assert.equal(M.entryText({ kind: 'would-warn', rule: 'loop', count: 3 }), 'Would have warned: stuck failing (3 times)');
  assert.equal(M.entryText({ kind: 'pace', rule: 'urgent', pct: 78, minutes: 40 }), 'Pace level: urgent (78%, out in about 40m)');
  assert.equal(M.entryText({ kind: 'session', rule: 'compact' }), 'Session start: compact');
  assert.equal(M.entryText({ kind: 'missed', rule: 'other' }), 'You said it should have warned you');
  assert.equal(M.entryText({ kind: 'unhelpful', rule: 'memory' }), 'You said a warning was not helpful: chat memory');
});

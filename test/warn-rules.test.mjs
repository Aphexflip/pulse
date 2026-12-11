import test from 'node:test';
import assert from 'node:assert/strict';
import { sendWarnings, unknownKeys, errorSignature, LoopWatch, QuietList } from '../server/warn-rules.mjs';
import { StuckDetector } from '../server/stuck.mjs';
import { narrate } from '../server/narrate.mjs';

const now = 1_800_000_000_000;
const snap = (over = {}) => ({ context: { pct: 10 }, contextAt: now - 1000, limits: null, limitsAt: now - 1000, lastRequestAt: now - 2000, memoryResetAt: null, ...over });
const rules = (reading, prompt = 'please rewrite the whole server', repeat = 0) => sendWarnings({ prompt, reading, repeat, now }).map(w => w.rule);
const five = (pct, resetsAt = (now + 3_600_000) / 1000) => ({ fiveHour: { pct, resetsAt }, sevenDay: null });

test('memory and limits fire from their thresholds, on fresh readings only', () => {
  assert.deepEqual(rules(snap({ context: { pct: 80 } })), ['memory']);
  assert.deepEqual(rules(snap({ context: { pct: 79 } })), []);
  assert.deepEqual(rules(snap({ limits: five(90) })), ['limit']);
  assert.deepEqual(rules(snap({ limits: five(89) })), []);
  assert.deepEqual(rules(snap({ context: { pct: 95 }, contextAt: now - 60_000, lastRequestAt: now - 1000 })), [], 'older than the last request');
  assert.deepEqual(rules(snap({ context: { pct: 95 }, contextAt: now - 60_000, lastRequestAt: null, memoryResetAt: now - 1000 })), [], 'from before a clear or compact');
  assert.deepEqual(rules(snap({ context: { pct: 95 }, contextAt: null })), []);
  assert.deepEqual(rules(snap({ limits: five(99, (now - 1) / 1000) })), [], 'the window has already reset');
  assert.deepEqual(rules(snap({ limits: null, context: null })), []);
});

test('both limits can fire, each with its own key', () => {
  const both = { fiveHour: { pct: 95, resetsAt: null }, sevenDay: { pct: 91, resetsAt: null } };
  assert.deepEqual(sendWarnings({ prompt: 'do the big job', reading: snap({ limits: both }), repeat: 0, now }).map(w => w.key), ['limit:fiveHour', 'limit:sevenDay']);
});

test('slash commands and short replies are never warned about; longer text is, in table order', () => {
  const full = snap({ context: { pct: 90 }, limits: five(95) });
  for (const prompt of ['/clear', '/compact', 'yes', 'continue', 'ok!', 'do it.']) assert.deepEqual(rules(full, prompt, 3), [], prompt);
  assert.deepEqual(rules(full, 'ok now rewrite the whole server', 3), ['memory', 'limit', 'repeat']);
  for (const w of sendWarnings({ prompt: 'rewrite it all', reading: full, repeat: 3, now })) assert.ok(w.why && w.fix.label && w.fix.text && Number.isFinite(w.level));
});

test('a reading that cannot be trusted is unknown, not cleared', () => {
  assert.deepEqual(unknownKeys(snap({ contextAt: null, limitsAt: null }), now).sort(), ['limit:fiveHour', 'limit:sevenDay', 'memory']);
  assert.deepEqual(unknownKeys(snap({ limits: { fiveHour: { pct: 1, resetsAt: null }, sevenDay: { pct: 1, resetsAt: null } } }), now), []);
});

const base = { session: 's1', promptId: 'p1' };
const fail = (cmd = 'npm test', error = 'Exit code 1\nexpected 1 got 2', session = 's1') => ({ ...base, session, kind: 'shell', phase: 'end', target: cmd, failed: true, interrupted: false, error });
const pass = (cmd = 'npm test') => ({ ...base, kind: 'shell', phase: 'end', target: cmd, failed: false, interrupted: false, error: '' });
const edit = () => ({ ...base, kind: 'edit', phase: 'end', target: 'a.js', failed: false });
const feed = (watch, events) => events.map(e => watch.feed(e)).map(w => (w ? w.level : 0));

test('three identical failures warn once, then again only at six', () => {
  assert.deepEqual(feed(new LoopWatch(), Array.from({ length: 6 }, () => fail())), [0, 0, 3, 0, 0, 6]);
});

test('the same error with different times counts; a different error starts over', () => {
  const timed = (a, b) => fail('npm test', `Exit code 1\n2026-11-30T0${a}:10:11Z failed at 12:0${a}:01 after ${b}ms duration_ms ${b}.5`);
  assert.deepEqual(feed(new LoopWatch(), [timed(1, 100), timed(2, 250), timed(3, 9)]), [0, 0, 3]);
  assert.deepEqual(feed(new LoopWatch(), [1, 2, 3].map(n => fail('npm test', `Exit code 1\nexpected ${n}`))), [0, 0, 0]);
  assert.notEqual(errorSignature('Exit code 1'), errorSignature('Exit code 2'));
});

test('it stays quiet when there was progress, or when sameness cannot be checked', () => {
  assert.deepEqual(feed(new LoopWatch(), [fail(), fail(), edit(), fail(), edit(), fail()]), [0, 0, 0, 0, 0, 0], 'tests meant to fail while being fixed');
  assert.deepEqual(feed(new LoopWatch(), [fail(), fail(), pass(), fail()]), [0, 0, 0, 0]);
  const stopped = { ...fail(), failed: false, interrupted: true };
  assert.deepEqual(feed(new LoopWatch(), [stopped, stopped, stopped]), [0, 0, 0]);
  assert.deepEqual(feed(new LoopWatch(), [fail('a'), fail('b'), fail('c'), fail('npm test', undefined, 's2'), fail()]), [0, 0, 0, 0, 0]);
  assert.deepEqual(feed(new LoopWatch(), [fail('x', ''), fail('x', ''), fail('x', '')]), [0, 0, 0]);
});

test('the whole error is compared, not only the part shown on screen', () => {
  const long = tail => narrate({ hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'x' }, error: `Exit code 1\n${'a'.repeat(400)} ${tail}`, session_id: 's' });
  assert.notEqual(long('first').errorSig, long('second').errorSig);
});

const w = (rule, level, key = rule) => ({ rule, key, level });

test('after being dismissed a problem stays quiet until it is worse', () => {
  const q = new QuietList();
  q.dismiss(w('memory', 82));
  assert.equal(q.allows(w('memory', 91)), false);
  assert.equal(q.allows(w('memory', 92)), true);
  q.dismiss(w('memory', 95));
  assert.equal(q.allows(w('memory', 98)), false);
  assert.equal(q.allows(w('memory', 99)), true);
  q.settle([]);
  assert.equal(q.allows(w('memory', 81)), true);
});

test('settling keeps problems that are still there; loops re-arm when a new run of failures starts', () => {
  const q = new QuietList();
  q.dismiss(w('memory', 85)); q.dismiss(w('loop', 3, 'loop:a'));
  q.settle(['memory']);
  assert.equal(q.allows(w('memory', 86)), false);
  assert.equal(q.allows(w('loop', 5, 'loop:a')), false);
  assert.equal(q.allows(w('loop', 6, 'loop:a')), true);
  assert.equal(q.allows(w('loop', 3, 'loop:a')), true);
  q.dismiss(w('repeat', 3));
  assert.equal(q.allows(w('repeat', 3)), true);
});

test('asking whether a prompt is a repeat changes nothing', () => {
  const s = new StuckDetector();
  const ask = () => ({ session: 's1', kind: 'prompt', phase: 'start', text: 'You asked: “please fix the login page now”' });
  s.feed(ask()); s.feed(ask());
  assert.equal(s.wouldRepeat('s1', ask().text), 3);
  assert.equal(s.wouldRepeat('s1', ask().text), 3);
  assert.equal(s.wouldRepeat('s2', ask().text), 0);
  assert.equal(s.wouldRepeat('s1', 'You asked: “yes”'), 0);
  assert.equal(s.feed(ask()).rule, 'prompt');
});

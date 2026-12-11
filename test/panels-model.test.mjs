import test from 'node:test';
import assert from 'node:assert/strict';
import { narrate } from '../server/narrate.mjs';
await import('../web/mind-model.js');
const { addItem, fromEvent, usageView, left } = globalThis.ClaudeGlassMindModel;

const MIN = 60_000, NOW = 1_800_000_000_000;

test('lines are newest first, never doubled, and capped at twelve', () => {
  let list = [];
  list = addItem(list, { key: 'a', tag: 'THINKING', text: 'one', at: 1 });
  list = addItem(list, { key: 'c', tag: 'DOING', text: 'three', at: 3 });
  list = addItem(list, { key: 'b', tag: 'SAYS', text: 'two', at: 2 }); // a summary read from disk can arrive after a later action
  list = addItem(list, { key: 'a', tag: 'THINKING', text: 'one', at: 1 });
  assert.deepEqual(list.map(i => i.key), ['c', 'b', 'a']);
  for (let i = 0; i < 80; i++) list = addItem(list, { key: 'k' + i, tag: 'DOING', text: 'x', at: 10 + i });
  assert.equal(list.length, 12);
});

test('a starting action is a first-person DOING line, using Claude\'s own reason when it gave one', () => {
  const ev = narrate({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls', description: 'Find the best connector' }, tool_use_id: 't1' });
  assert.deepEqual(fromEvent({ ...ev, id: 4, ts: 9 }), { key: 'e4', tag: 'DOING', kind: 'shell', text: "I'm finding the best connector.", at: 9, sub: 'ls' });
  const plain = narrate({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: 'a.txt' } });
  assert.equal(fromEvent({ ...plain, id: 5, ts: 9 }).text, "I'm reading a.txt to understand it.");
});

test('questions are in first person, your own prompt is not shown, failures and the finish are', () => {
  const ask = fromEvent({ id: 1, ts: 1, kind: 'notify', phase: 'start', text: 'Claude needs your permission to use Bash' });
  assert.equal(ask.tag, 'ASKING'); assert.equal(ask.text, 'I need your OK to use Bash.');
  assert.equal(fromEvent({ id: 2, ts: 1, kind: 'prompt', phase: 'start', text: 'You asked: “x”' }), null);
  assert.equal(fromEvent({ id: 3, ts: 1, kind: 'read', phase: 'end', text: 'Read a' }), null);
  assert.deepEqual(fromEvent({ id: 6, ts: 2, kind: 'shell', phase: 'end', failed: true, target: 'npm test', text: 'Failed: npm test' }), { key: 'e6', tag: 'FAILED', kind: 'fail', text: 'That step failed: npm test.', at: 2 });
  assert.equal(fromEvent({ id: 7, ts: 3, kind: 'done', phase: 'end', text: 'Finished. Your turn.' }).text, "I'm finished. It's your turn.");
});

test('actions are put into first person without any AI call', () => {
  const { firstPerson } = globalThis.ClaudeGlassMindModel;
  assert.equal(firstPerson('Changing src/login.js'), "I'm changing src/login.js.");
  assert.equal(firstPerson('Now running the tests to check the work'), "I'm running the tests to check the work.");
  assert.equal(firstPerson('Searching the web for “cats”'), "I'm searching the web for “cats”.");
  assert.equal(firstPerson('Run the linter'), "I'm running the linter.");
  assert.equal(firstPerson('Something unusual happened'), 'Something unusual happened.');
});

test('a transcript line is shown as plain text', () => {
  const t = globalThis.ClaudeGlassMindModel.fromThought({ key: 'k', kind: 'note', text: '**Bold** and `code`.\n\n## Next', at: 1 });
  assert.deepEqual(t, { key: 'tk', tag: 'SAYS', kind: 'says', text: 'Bold and code.\nNext', at: 1 });
});

test('time left reads in days, hours, minutes and seconds', () => {
  assert.equal(left(3 * 1440 * MIN + 4 * 60 * MIN), '3d 4h');
  assert.equal(left(134 * MIN + 5000), '2h 14m');
  assert.equal(left(4 * MIN + 7000), '4m 07s');
  assert.equal(left(-1), '');
});

const snap = (pace, extra = {}) => ({ limits: { fiveHour: { pct: 47, resetsAt: (NOW + 134 * MIN) / 1000 }, sevenDay: { pct: 78, resetsAt: null } }, limitsAt: NOW - 8000, pace, limitsNote: 'why', ...extra });

test('the usage card says used, left, reset, pace and age', () => {
  const v = usageView(snap({ status: 'on-track', perHour: 12 }), NOW);
  assert.equal(v.five.main, '47% used · 53% left');
  assert.equal(v.five.reset, 'resets in 2h 14m');
  assert.equal(v.week.main, '78% used · 22% left');
  assert.equal(v.pace.text, 'About 12% per hour (estimate). On track to last until the reset.');
  assert.equal(v.fresh, 'Reading received 8s ago');
});

test('running out is a warning with the time before the reset', () => {
  const v = usageView(snap({ status: 'run-out', perHour: 40, runsOutAt: NOW + 80 * MIN }), NOW);
  assert.equal(v.pace.level, 'warn');
  assert.match(v.pace.text, /About 40% per hour \(estimate\)\. At this pace you run out in about 1h 20m, before the reset\./);
});

test('missing or outdated figures are never shown as current numbers', () => {
  const none = usageView({ limits: null, limitsAt: null, pace: null, limitsNote: 'why' }, NOW);
  assert.equal(none.five, null);
  assert.equal(none.note, 'why');
  const old = usageView(snap({ status: 'stale', perHour: null }), NOW + 200 * MIN);
  assert.equal(old.five.main, 'Window has reset. Waiting for a new reading.');
  assert.equal(old.five.pct, null);
});

test('"thinking now" shows only while thinking and nothing newer has arrived', () => {
  const { pendingThought } = globalThis.ClaudeGlassMindModel;
  const phase = { phase: 'thinking', since: 100 };
  assert.equal(pendingThought(phase, undefined), true);
  assert.equal(pendingThought(phase, { tag: 'DOING', at: 50 }), true);
  assert.equal(pendingThought(phase, { tag: 'YOU', at: 101 }), true, 'your own prompt is not Claude\'s thought');
  assert.equal(pendingThought(phase, { tag: 'THINKING', at: 150 }), false);
  assert.equal(pendingThought({ phase: 'done', since: 200 }, { tag: 'SAYS', at: 150 }), false);
  assert.equal(pendingThought(null, undefined), false);
});

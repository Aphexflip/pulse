import test from 'node:test';
import assert from 'node:assert/strict';
import { PaceWatch, slowDownTips } from '../server/pace-level.mjs';

const MIN = 60_000, now = 1_800_000_000_000;
const reset = mins => (now + mins * MIN) / 1000;
const running = (mins, at = now) => ({ status: 'run-out', perHour: 26, runsOutAt: at + mins * MIN });

test("the owner's example is Watch, with the gap and the target", () => {
  const p = new PaceWatch();
  p.reading(running(188), reset(260), now);
  assert.deepEqual(p.read(17, now), { level: 'watch', gapMs: 72 * MIN, targetPerHour: 19, announce: true });
  assert.equal(p.read(17, now).announce, false);
});

test('Urgent needs two close readings in a row, and goes away when the reading is old', () => {
  const p = new PaceWatch();
  p.reading(running(40), reset(130), now);
  assert.equal(p.read(78, now).level, 'watch');
  p.reading(running(39), reset(130), now + MIN);
  const second = p.read(79, now + MIN);
  assert.equal(second.level, 'urgent');
  assert.equal(second.announce, true);
  assert.equal(p.read(79, now + 12 * MIN).level, 'watch');
});

test('a single spike is not Urgent', () => {
  const p = new PaceWatch();
  p.reading(running(40), reset(130), now);
  p.reading(running(180), reset(260), now + MIN);
  p.reading(running(40), reset(130), now + 2 * MIN);
  assert.equal(p.read(50, now + 2 * MIN).level, 'watch');
});

test('it announces again after dropping out, and in a new window', () => {
  const p = new PaceWatch();
  p.reading(running(100), reset(260), now);
  assert.equal(p.read(30, now).announce, true);
  p.reading({ status: 'on-track', perHour: 5, runsOutAt: null }, reset(260), now);
  assert.deepEqual(p.read(30, now), { level: 'calm', gapMs: null, targetPerHour: null, announce: false });
  p.reading(running(100), reset(260), now);
  assert.equal(p.read(30, now).announce, true);
  p.reading(running(100), reset(560), now);
  assert.equal(p.read(30, now).announce, true);
});

test('no reading, too few readings and a finished window are calm', () => {
  const p = new PaceWatch();
  assert.equal(p.read(10, now).level, 'calm');
  p.reading({ status: 'collecting', perHour: null, runsOutAt: null }, reset(100), now);
  assert.equal(p.read(10, now).level, 'calm');
  p.reading(running(30), reset(50), now);
  assert.equal(p.read(90, now + 60 * MIN).level, 'calm');
});

test('tips: measured ones first, three at most, general ones only to fill, and no promised savings', () => {
  const all = slowDownTips({ memoryPct: 62, model: 'Opus 5.5', helperRecent: true, summaryOn: true });
  assert.equal(all.length, 3);
  assert.ok(all.every(t => !t.general && t.why));
  assert.equal(all[0].insert, '/clear');
  assert.match(all[1].text, /worse/);
  const none = slowDownTips({ memoryPct: null, model: null, helperRecent: false, summaryOn: false });
  assert.equal(none.length, 3);
  assert.ok(none.every(t => t.general));
  const one = slowDownTips({ memoryPct: 49, model: 'Sonnet 5.5', helperRecent: false, summaryOn: true });
  assert.deepEqual(one.map(t => t.general), [false, true, true]);
  assert.equal(one[0].action, 'summary-off');
  for (const tip of [...all, ...none, ...one]) assert.doesNotMatch(tip.text, /\d\s*%/);
});

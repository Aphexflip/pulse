import test from 'node:test';
import assert from 'node:assert/strict';
await import('../web/coach-model.js');
const { turnEvent, receipt, tips, shouldAlert } = globalThis.ClaudeGlassCoach;

const snap = (out, pct, extra = {}) => ({ session: { output: out, requests: 3 }, limits: { fiveHour: { pct }, sevenDay: { pct: 40 } }, context: { pct: 10 }, model: 'Sonnet 5.5', pace: null, ...extra });
const ev = (kind, o = {}) => ({ kind, phase: 'start', ts: 1000, target: '', text: '', ...o });
const run = list => list.reduce((t, [e, s]) => turnEvent(t, e, s), null);

test('a receipt counts what one turn did and what it used', () => {
  const t = run([[ev('prompt', { text: 'You asked: “do it”' }), snap(100, 55)],
    [ev('edit', { target: 'a' })], [ev('edit', { target: 'a' })], [ev('write', { target: 'b' })],
    [ev('shell')], [ev('shell', { phase: 'end', failed: true })], [ev('done', { phase: 'end', ts: 135_000 })]]);
  assert.deepEqual(receipt(t, snap(4310, 58)), { title: 'Request took 2m 14s, waits included', rows: ['2 files changed', '1 command · 1 failed', '4,210 output tokens this turn, helpers included', '5-hour limit: 55% → 58%'] });
});

test('no receipt until the turn is done, and unknown figures are left out', () => {
  const t = run([[ev('prompt'), null]]);
  assert.equal(receipt(t, null), null);
  const done = turnEvent(t, ev('done', { phase: 'end', ts: 6000 }));
  assert.deepEqual(receipt(done, null).rows, ['0 files changed', '0 commands']);
});

test('a reset window is not shown as a drop', () => {
  const t = run([[ev('prompt'), snap(0, 90)], [ev('done', { phase: 'end' })]]);
  assert.ok(receipt(t, snap(10, 2)).rows.includes('5-hour limit: 2% (it reset during this turn)'));
});

test('tips follow the limits, the context and the model, three at most, most urgent first', () => {
  const list = tips(null, snap(0, 90, { limits: { fiveHour: { pct: 90 }, sevenDay: { pct: 85 } }, context: { pct: 80 }, model: 'Opus 5.5', pace: { status: 'run-out' } }));
  assert.equal(list.length, 3);
  assert.equal(list[0].area, 'Usage');
  assert.ok(tips(null, snap(0, 10, { context: { pct: 75 } })).some(x => x.text.includes('/compact')));
  assert.ok(tips(null, snap(0, 10, { limits: { sevenDay: { pct: 80 } }, model: 'Opus 5.5' })).some(x => x.area === 'Model'));
  assert.deepEqual(tips(null, snap(0, 10)), []);
});

test('prompt tips come from how the last turn went', () => {
  const vague = run([[ev('prompt', { text: 'You asked: “fix it”' }), snap(0, 10)], [ev('done', { phase: 'end' })]]);
  assert.ok(tips(vague, snap(0, 10)).some(x => x.area === 'Prompt'));
  const yes = run([[ev('prompt', { text: 'You asked: “yes”' }), snap(0, 10)], [ev('done', { phase: 'end' })]]);
  assert.deepEqual(tips(yes, snap(0, 10)), [], 'a short answer to a question is fine');
  const hunt = run([[ev('prompt', { text: 'You asked: “change the colour of the main button please”' }), snap(0, 10)], ...Array.from({ length: 8 }, () => [ev('search')])]);
  assert.ok(tips(hunt, snap(0, 10)).some(x => x.text.includes('file')));
});

test('usage warnings never crowd out the other kinds', () => {
  const t = run([[ev('prompt', { text: 'You asked: “fix it”' }), snap(0, 10)], [ev('done', { phase: 'end' })]]);
  const list = tips(t, snap(0, 90, { limits: { fiveHour: { pct: 90 }, sevenDay: { pct: 85 } }, context: { pct: 80 }, model: 'Opus 5.5' }));
  assert.deepEqual(list.map(x => x.area), ['Usage', 'Model', 'Prompt']);
});

test('alerts fire once, when Claude goes from working to needing you', () => {
  assert.equal(shouldAlert('thinking', 'done'), true);
  assert.equal(shouldAlert('running', 'waiting'), true);
  assert.equal(shouldAlert('done', 'waiting'), false, 'the idle reminder after finishing');
  assert.equal(shouldAlert(undefined, 'done'), false);
  assert.equal(shouldAlert('thinking', 'reading'), false);
});

test('every tip comes with one line you can put in the Claude box', () => {
  const t = run([[ev('prompt', { text: 'You asked: “fix it”' }), snap(0, 10)], [ev('shell', { phase: 'end', failed: true })], [ev('shell', { phase: 'end', failed: true })], ...Array.from({ length: 8 }, () => [ev('read')]), [ev('done', { phase: 'end' })]]);
  const seen = [];
  for (const s of [snap(0, 90), snap(0, 90, { pace: { status: 'run-out' }, limits: { sevenDay: { pct: 85 } }, context: { pct: 80 }, model: 'Opus 5.5' }), snap(0, 10), snap(0, 10, { context: { pct: 80 } })]) seen.push(...tips(t, s));
  assert.ok(seen.length >= 6);
  for (const tip of seen) assert.ok(tip.prompt && tip.prompt.split(String.fromCharCode(10)).length === 1 && !tip.prompt.includes(String.fromCharCode(13)) && !tip.prompt.includes(String.fromCharCode(27)), tip.text);
  assert.ok(seen.some(x => x.prompt === '/compact') && seen.some(x => x.prompt === '/model sonnet'));
});

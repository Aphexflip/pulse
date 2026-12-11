import test from 'node:test';
import assert from 'node:assert/strict';
await import('../web/live-model.js');
const { applyEvent, diffStat, banner, dotsPerSecond, choosePhase, tokenRate, STALL_MS } = globalThis.ClaudeGlassLive;

const start = (kind, extra = {}) => ({ kind, phase: 'start', toolUseId: extra.id || kind + Math.random(), target: 'x', text: 'Doing ' + kind, ...extra });
const end = (kind, extra = {}) => ({ kind, phase: 'end', target: 'x', ...extra });

test('a tool start creates a running card with a badge and the target', () => {
  const [c] = applyEvent([], start('shell', { id: 'a', target: 'npm test', text: 'Now running the tests to check the work' }), 1000);
  assert.equal(c.state, 'running');
  assert.equal(c.badge, 'RUN');
  assert.equal(c.detail, 'npm test');
  assert.equal(c.startedAt, 1000);
  assert.equal(c.endedAt, null);
});

test('an end finishes the matching card: ok, failed and interrupted', () => {
  let cards = applyEvent([], start('shell', { id: 'a', target: 'npm test' }), 1000);
  cards = applyEvent(cards, end('shell', { toolUseId: 'a', failed: false }), 4000);
  assert.equal(cards[0].state, 'ok'); assert.equal(cards[0].endedAt, 4000); assert.equal(cards.length, 1);
  let f = applyEvent([], start('shell', { id: 'b', target: 'x' }), 1000);
  f = applyEvent(f, end('shell', { toolUseId: 'b', failed: true, error: 'Exit code 1' }), 2000);
  assert.equal(f[0].state, 'bad'); assert.equal(f[0].detail, 'Exit code 1');
  let i = applyEvent([], start('shell', { id: 'c', target: 'x' }), 1000);
  i = applyEvent(i, end('shell', { toolUseId: 'c', failed: false, interrupted: true }), 2000);
  assert.equal(i[0].state, 'stopped');
});

test('an end with no start still creates a finished card and never throws', () => {
  const cards = applyEvent([], end('read', { toolUseId: 'zzz', target: 'a.js' }), 500);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].state, 'ok');
  assert.doesNotThrow(() => applyEvent([], null, 1)); assert.doesNotThrow(() => applyEvent([], {}, 1));
});

test('an edit card carries +added -removed from the diff', () => {
  const diff = [{ sign: '-', text: 'a' }, { sign: '+', text: 'b' }, { sign: '+', text: 'c' }];
  const [c] = applyEvent([], start('edit', { id: 'e', target: 'a.js', diff }), 1000);
  assert.deepEqual(c.stat, { added: 2, removed: 1 });
  assert.equal(c.badge, 'EDIT');
  assert.deepEqual(diffStat(diff), { added: 2, removed: 1 });
  assert.deepEqual(diffStat(undefined), { added: 0, removed: 0 });
});

test('quick consecutive reads group into one card and finish together', () => {
  let cards = [];
  cards = applyEvent(cards, start('read', { id: 'r1', target: 'a.js' }), 1000);
  cards = applyEvent(cards, start('read', { id: 'r2', target: 'b.js' }), 1200);
  cards = applyEvent(cards, start('read', { id: 'r3', target: 'c.js' }), 1400);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].count, 3);
  assert.match(cards[0].title, /Reading 3 files/);
  cards = applyEvent(cards, end('read', { toolUseId: 'r1' }), 1500);
  assert.equal(cards[0].state, 'running', 'still waiting on two reads');
  cards = applyEvent(cards, end('read', { toolUseId: 'r2' }), 1600);
  cards = applyEvent(cards, end('read', { toolUseId: 'r3' }), 1700);
  assert.equal(cards[0].state, 'ok');
  assert.match(cards[0].title, /Read 3 files/);
});

test('a read after another kind of card is a separate card', () => {
  let cards = applyEvent([], start('read', { id: 'r1', target: 'a.js' }), 1000);
  cards = applyEvent(cards, start('shell', { id: 's1', target: 'ls' }), 1100);
  cards = applyEvent(cards, start('read', { id: 'r2', target: 'b.js' }), 1200);
  assert.equal(cards.length, 3);
});

test('200 events keep at most 40 cards', () => {
  let cards = [];
  for (let i = 0; i < 200; i++) cards = applyEvent(cards, start('shell', { id: 'c' + i, target: 'cmd' + i }), 1000 + i);
  assert.equal(cards.length, 40);
  assert.equal(cards[0].detail, 'cmd199', 'newest first');
});

test('a notification is an ask card that finishes on later activity; prompt and done are single cards', () => {
  let cards = applyEvent([], { kind: 'notify', phase: 'start', text: 'Claude needs your permission to use Bash' }, 1000);
  assert.equal(cards[0].state, 'ask'); assert.equal(cards[0].badge, 'ASK');
  cards = applyEvent(cards, start('shell', { id: 'x', target: 'git push' }), 5000);
  assert.equal(cards.find(c => c.badge === 'ASK').state, 'ok');
  const p = applyEvent([], { kind: 'prompt', phase: 'start', text: 'You asked: “go”' }, 1);
  assert.equal(p[0].badge, 'YOU'); assert.equal(p[0].state, 'ok');
  assert.equal(applyEvent([], { kind: 'done', phase: 'end', text: 'Finished.' }, 1)[0].badge, 'DONE');
});

test('banner: the clock counts from phase.since, so a page loaded mid-turn is right', () => {
  const phase = { phase: 'thinking', title: 'The model is thinking', icon: '🧠', waitFor: 'Anthropic', doing: 'x', since: 10000 };
  assert.equal(banner(phase, null, 17500).clock, 7.5);
  assert.equal(banner(phase, null, 17500).colorKey, 'violet');
});

test('banner: with no phase it is Idle, never empty', () => {
  const b = banner(null, null, 5000);
  assert.equal(b.title, 'Idle');
  assert.ok(b.waitFor && b.doing && b.icon);
});

test('banner: shows tokens received, and stalls only when tokens stop rising', () => {
  const phase = { phase: 'thinking', title: 't', icon: 'i', waitFor: 'w', doing: 'd', since: 0 };
  const rising = { tokens: 1200, seconds: 9, at: 9000, tokensChangedAt: 9000 };
  const ok = banner(phase, rising, 10000);
  assert.match(ok.sub, /1\.2k tokens/);
  assert.equal(ok.stalled, false);
  const stuck = banner(phase, rising, 9000 + STALL_MS + 1000);
  assert.equal(stuck.stalled, true);
  assert.match(stuck.sub, /No new tokens for 21s/);
  assert.match(stuck.sub, /network or overload/);
  assert.equal(banner({ ...phase, phase: 'running' }, rising, 99999).stalled, false, 'only the thinking phase can stall');
});

test('dotsPerSecond follows the token rate, clamps to 1..8, and is 0 without data', () => {
  const a = { tokens: 100, at: 1000 };
  assert.equal(dotsPerSecond(a, { tokens: 138, at: 2000 }), 4);
  assert.equal(dotsPerSecond(a, { tokens: 100000, at: 2000 }), 8);
  assert.equal(dotsPerSecond(a, { tokens: 101, at: 2000 }), 1);
  assert.equal(dotsPerSecond(a, { tokens: 100, at: 2000 }), 0, 'flat tokens: no dots');
  assert.equal(dotsPerSecond(null, a), 0);
  assert.equal(dotsPerSecond(a, { tokens: null, at: 2000 }), 0);
});

test('a long tool does not cause a false stall the moment thinking resumes', () => {
  const phase = { phase: 'thinking', title: 't', icon: 'i', waitFor: 'w', doing: 'd', since: 100000 };
  const spin = { tokens: 500, at: 100100, tokensChangedAt: 60000 };   // tokens were flat for the 40 s the tool ran
  assert.equal(banner(phase, spin, 100200).stalled, false);
  const later = banner(phase, spin, 100000 + STALL_MS + 1000);
  assert.equal(later.stalled, true, 'but a real stall after thinking resumed is still reported');
  assert.match(later.sub, /No new tokens for 21s/);
});

test('spinner numbers are never shown for a session that is not the dock terminal', () => {
  const phase = { phase: 'thinking', title: 't', icon: 'i', waitFor: 'w', doing: 'd', since: 0, dock: false };
  const b = banner(phase, { tokens: 900, at: 500, tokensChangedAt: 500 }, 1000);
  assert.doesNotMatch(b.sub, /tokens/);
  assert.equal(b.stalled, false);
});

test('an ask card also finishes when a tool ends (the user answered and the tool ran)', () => {
  let cards = applyEvent([], { kind: 'notify', phase: 'start', text: 'needs permission' }, 1000);
  cards = applyEvent(cards, end('shell', { toolUseId: 'never-seen' }), 5000);
  assert.equal(cards.find(c => c.badge === 'ASK').state, 'ok');
});

test('a failed read inside a grouped card keeps the whole card failed', () => {
  let cards = [];
  cards = applyEvent(cards, start('read', { id: 'a', target: 'x' }), 0);
  cards = applyEvent(cards, start('read', { id: 'b', target: 'y' }), 100);
  cards = applyEvent(cards, end('read', { toolUseId: 'a', failed: true, error: 'ENOENT' }), 200);
  assert.equal(cards[0].state, 'running', 'still one read in flight');
  cards = applyEvent(cards, end('read', { toolUseId: 'b', failed: false }), 300);
  assert.equal(cards.length, 1);
  assert.equal(cards[0].state, 'bad');
  assert.match(cards[0].title, /Read 2 files/);
  assert.match(cards[0].title, /failed/);
});

test('a new read never merges into a card that already failed', () => {
  let cards = applyEvent([], start('read', { id: 'a', target: 'x' }), 0);
  cards = applyEvent(cards, end('read', { toolUseId: 'a', failed: true, error: 'ENOENT' }), 100);
  cards = applyEvent(cards, start('read', { id: 'b', target: 'y' }), 200);
  assert.equal(cards.length, 2);
  assert.equal(cards[1].state, 'bad');
});

test('a prompt or done closes cards whose tool never reported an end', () => {
  let cards = applyEvent([], start('shell', { id: 'z', target: 'x' }), 0);
  cards = applyEvent(cards, { kind: 'done', phase: 'end', text: 'Finished.' }, 5000);
  assert.equal(cards.find(c => c.badge === 'RUN').state, 'stopped');
  assert.notEqual(cards.find(c => c.badge === 'RUN').endedAt, null);
});

test('a helper-stop with no tool id changes nothing (it cannot say which helper)', () => {
  let cards = applyEvent([], start('agent', { id: 'A', target: 'a' }), 0);
  cards = applyEvent(cards, start('agent', { id: 'B', target: 'b' }), 100);
  const before = cards.map(c => c.state);
  const after = applyEvent(cards, { kind: 'agent', phase: 'end', text: 'A helper finished its job.' }, 200);
  assert.deepEqual(after.map(c => c.state), before);
  assert.equal(after.length, cards.length);
});

test('choosePhase: visible sessions only, newest wins, ties go to the later phase', () => {
  const e = (session, dock, seen, since) => ({ phase: { session, dock, since, phase: 'thinking' }, seen });
  assert.equal(choosePhase([e('a', false, 5, 1)], false), null);
  assert.equal(choosePhase([e('a', false, 5, 1)], true).session, 'a');
  assert.equal(choosePhase([e('old', true, 10, 100), e('new', true, 10, 900)], false).session, 'new', 'same seen: later since wins');
  assert.equal(choosePhase([e('a', true, 20, 1), e('b', true, 10, 999)], false).session, 'a', 'higher seen wins');
  assert.equal(choosePhase([], true), null);
});

test('the banner passes the phase meaning along, and Idle has one too', () => {
  const phase = { phase: 'thinking', title: 't', icon: 'i', waitFor: 'w', doing: 'd', means: 'the AI is working out its reply', since: 0 };
  assert.equal(banner(phase, null, 1000).means, 'the AI is working out its reply');
  const idle = banner(null, null, 1000);
  assert.equal(typeof idle.means, 'string');
  assert.ok(idle.means.length > 10);
});

test('every kind of card explains its badge in plain words', () => {
  const kinds = ['read', 'search', 'edit', 'write', 'shell', 'web', 'agent', 'tool'];
  const means = new Set();
  for (const kind of kinds) {
    const [c] = applyEvent([], { kind, phase: 'start', toolUseId: 'x' + kind, target: 't', text: 'Doing ' + kind }, 1000);
    assert.equal(typeof c.means, 'string', kind);
    assert.ok(c.means.length >= 10 && c.means.length <= 70, kind + ': ' + c.means);
    means.add(c.means);
  }
  for (const ev of [{ kind: 'prompt', phase: 'start', text: 'You asked' }, { kind: 'done', phase: 'end', text: 'Finished' }, { kind: 'notify', phase: 'start', text: 'needs permission' }]) {
    const [c] = applyEvent([], ev, 1000);
    assert.ok(c.means && c.means.length >= 10, ev.kind);
    means.add(c.means);
  }
  assert.ok(means.size >= 10, 'distinct explanations, except edit and write which share one');
});

const think = (detail, since = 10000) => ({ phase: 'thinking', title: 'The model is thinking', icon: 'i', waitFor: 'w', doing: 'd', means: 'm', detail, since, dock: true });

test('stage 1: right after your prompt, it says the message was sent and no word has come back', () => {
  const b = banner(think('prompt'), null, 13200);
  assert.equal(b.stage, 'sent');
  assert.match(b.stageLabel, /1 of 2/);
  assert.match(b.waitFor, /first word/);
  assert.match(b.sub, /Your message was sent 3s ago\. No reply yet/);
});

test('stage 1 after a tool says the tool result went back to the model', () => {
  const b = banner(think('result'), null, 12000);
  assert.equal(b.stage, 'sent');
  assert.match(b.waitFor, /tool result/);
  assert.match(b.sub, /The tool result was sent 2s ago/);
});

test('stage 1 also holds when the spinner has no tokens yet', () => {
  const b = banner(think('prompt'), { tokens: null, at: 10500, tokensChangedAt: 0, firstTokenAt: 0 }, 12000);
  assert.equal(b.stage, 'sent');
});

test('stage 2: tokens arriving shows the count, the rate, and how long the first word took', () => {
  const spin = { tokens: 412, at: 15000, tokensChangedAt: 15000, firstTokenAt: 12100 };
  const b = banner(think('prompt'), spin, 15200, { rate: 41.4 });
  assert.equal(b.stage, 'streaming');
  assert.match(b.stageLabel, /2 of 2/);
  assert.match(b.waitFor, /finish writing/);
  assert.match(b.sub, /412 tokens/);
  assert.match(b.sub, /about 41 per second/);
  assert.match(b.sub, /First word took 2\.1s/);
});

test('stage 2 without a known rate leaves the rate out instead of inventing one', () => {
  const b = banner(think('prompt'), { tokens: 50, at: 11000, tokensChangedAt: 11000, firstTokenAt: 10800 }, 11100);
  assert.doesNotMatch(b.sub, /per second/);
});

test('quiet: no new tokens for a long time is its own stage with an honest label', () => {
  const spin = { tokens: 300, at: 15000, tokensChangedAt: 15000, firstTokenAt: 11000 };
  const b = banner(think('prompt'), spin, 15000 + STALL_MS + 3000);
  assert.equal(b.stage, 'quiet');
  assert.equal(b.stalled, true);
  assert.match(b.stageLabel, /Stalled/);
  assert.match(b.waitFor, /nothing new has arrived for 23s/);
  assert.match(b.sub, /network or overload/);
});

test('other phases have no stage and keep their own waitFor', () => {
  const p = { phase: 'running', title: 't', icon: 'i', waitFor: 'The command, running on your PC.', doing: 'd', means: 'm', since: 0, dock: true };
  const b = banner(p, null, 5000);
  assert.equal(b.stage, null);
  assert.equal(b.stageLabel, '');
  assert.equal(b.waitFor, 'The command, running on your PC.');
});

test('tokenRate is tokens per second between two samples, and 0 when flat or unknown', () => {
  assert.equal(tokenRate({ tokens: 100, at: 1000 }, { tokens: 150, at: 2000 }), 50);
  assert.equal(tokenRate({ tokens: 100, at: 1000 }, { tokens: 100, at: 2000 }), 0);
  assert.equal(tokenRate(null, { tokens: 1, at: 1 }), 0);
  assert.equal(tokenRate({ tokens: 5, at: 1000 }, { tokens: null, at: 2000 }), 0);
});

test('banner: the clock says what it is counting', () => {
  const at = phase => banner({ phase, title: 't', icon: 'i', waitFor: 'w', doing: 'd', since: 0 }, null, 1000).clockLabel;
  assert.equal(at('running'), 'in this step');
  assert.equal(at('thinking'), 'in this step');
  assert.equal(at('waiting'), 'waiting for you');
  assert.equal(at('done'), 'since Claude finished');
  assert.equal(at('idle'), 'since idle');
  assert.equal(banner(null, null, 1000).clockLabel, '');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSummary, summaryArgs } from '../server/summary.mjs';
import { parseThoughtLine } from '../server/thoughts.mjs';
import '../web/coach-model.js';
import '../web/summary-model.js';

const { turnSummary, view, WAIT_MS } = globalThis.ClaudeGlassSummary;
const REPLY = 'I changed it.\n\n**WHAT I DID**\n- Renamed the app\n- Updated the `README`\n\n**WHAT YOU NEED TO DO**\n- Open the app and check the title\n';
const line = (text, extra = {}) => JSON.stringify({ type: 'assistant', uuid: 'u1', timestamp: '2026-11-26T10:00:05.000Z', message: { id: 'm1', content: [{ type: 'text', text }] }, ...extra });

test('claude is asked for a summary; other programs are not, it can be turned off, and your own prompt is kept', () => {
  const args = summaryArgs([], { isClaude: true, env: {} });
  assert.equal(args[0], '--append-system-prompt');
  assert.match(args[1], /WHAT I DID/);
  assert.match(args[1], /WHAT YOU NEED TO DO/);
  assert.doesNotMatch(args[1], /["&|<>^%\r\n]/, 'safe to pass on a Windows command line');
  assert.deepEqual(summaryArgs(['x'], { isClaude: false, env: {} }), ['x']);
  assert.deepEqual(summaryArgs([], { isClaude: true, env: { CLAUDE_GLASS_NO_SUMMARY: '1' } }), []);
  assert.deepEqual(summaryArgs(['--append-system-prompt', 'mine'], { isClaude: true, env: {} }), ['--append-system-prompt', 'mine']);
});

test('the two headings become two plain lists, and the rest of the reply is kept apart', () => {
  const s = parseSummary(REPLY);
  assert.deepEqual(s.did, ['Renamed the app', 'Updated the README']);
  assert.deepEqual(s.todo, ['Open the app and check the title']);
  assert.equal(s.before, 'I changed it.');
});

test('other heading styles, numbered items, wrapped lines and Nothing are understood', () => {
  const s = parseSummary('## What I did:\n1. Looked at the code\n   and found the cause\n\n## What you need to do:\nNothing.');
  assert.deepEqual(s.did, ['Looked at the code and found the cause']);
  assert.deepEqual(s.todo, []);
  assert.deepEqual(parseSummary('WHAT I DID\n- a\nWHAT YOU NEED TO DO\n- Nothing until the tests finish, then restart').todo, ['Nothing until the tests finish, then restart']);
});

test('a reply without both headings is not a summary', () => {
  assert.equal(parseSummary('Here is what I did: lots.'), null);
  assert.equal(parseSummary('WHAT I DID\n- a'), null);
  assert.equal(parseSummary('WHAT I DID\nWHAT YOU NEED TO DO\n'), null);
  assert.equal(parseSummary(null), null);
});

test('the summary survives a long reply, and is not repeated in the thinking feed', () => {
  const [item] = parseThoughtLine(line('x'.repeat(5000) + '\n' + REPLY));
  assert.deepEqual(item.summary.todo, ['Open the app and check the title']);
  assert.doesNotMatch(item.text, /WHAT YOU NEED/);
  const [only] = parseThoughtLine(line('WHAT I DID\n- a\nWHAT YOU NEED TO DO\n- Nothing'));
  assert.equal(only.text, '');
  assert.ok(only.summary);
  assert.deepEqual(parseThoughtLine(line(REPLY, { isSidechain: true })), []);
});

const T = 1_000_000;
const ev = (kind, ts, extra = {}) => ({ kind, ts, phase: 'start', text: '', ...extra });
const run = (...steps) => steps.reduce((s, [type, value]) => turnSummary(s, type, value), null);
const thought = (at, extra) => ({ key: 'k' + at, kind: 'note', at, text: '', ...extra });
const SUM = { did: ['Renamed the app'], todo: ['Check the title'] };

test('nothing shows while Claude is working; the card appears with its summary and the facts from hooks', () => {
  let s = run(['event', ev('prompt', T)], ['event', ev('edit', T + 1, { target: 'a.js' })], ['event', ev('shell', T + 2)], ['event', ev('shell', T + 3, { phase: 'end', failed: true })]);
  assert.equal(view(s, T + 4), null);
  s = turnSummary(s, 'thought', thought(T + 5000, { summary: SUM }));
  s = turnSummary(s, 'event', ev('done', T + 6000, { phase: 'end' }));
  const v = view(s, T + 6000);
  assert.deepEqual(v.todo, ['Check the title']);
  assert.deepEqual(v.did, ['Renamed the app']);
  assert.equal(v.facts, 'Took 6s, waits included · 1 file changed · 1 command');
  assert.equal(v.warning, '1 step failed during this request.');
});

test('with no summary it waits a moment, then says so and shows the end of the reply', () => {
  const s = run(['event', ev('prompt', T)], ['thought', thought(T + 10, { text: 'First part.\nShould I push it?' })], ['event', ev('done', T + 100, { phase: 'end' })]);
  assert.equal(view(s, T + 200).state, 'waiting');
  const v = view(s, T + 100 + WAIT_MS);
  assert.equal(v.state, 'missing');
  assert.match(v.tail, /Should I push it\?$/);
});

test('a new request clears the card, and a late summary from the last one is ignored', () => {
  let s = run(['event', ev('prompt', T)], ['thought', thought(T + 5, { summary: SUM })], ['event', ev('prompt', T + 100)]);
  assert.equal(view(s, T + 101), null);
  s = turnSummary(s, 'thought', thought(T + 50, { summary: SUM }));
  assert.equal(view(s, T + 101), null);
});

test('every script and stylesheet the dashboard asks for is actually served', async () => {
  const { createDock } = await import('../server/index.mjs');
  const dock = createDock({ port: 0, noTerminal: true, writeRuntime: false, stateDir: (await import('node:fs')).mkdtempSync((await import('node:path')).join((await import('node:os')).tmpdir(), 'claude-glass-static-')) });
  const { port } = await dock.start();
  const html = await (await fetch(`http://127.0.0.1:${port}/`)).text();
  const urls = [...html.matchAll(/(?:src|href)="(\/[^"#?]+\.(?:js|css))"/g)].map(m => m[1]);
  assert.ok(urls.includes('/summary.js'));
  for (const url of urls) assert.equal((await fetch(`http://127.0.0.1:${port}${url}`)).status, 200, url);
  await dock.close();
});

test('once Claude has finished, a late step from a background helper does not wipe the summary', () => {
  const s = run(['event', ev('prompt', T)], ['thought', thought(T + 10, { summary: SUM })], ['event', ev('done', T + 20, { phase: 'end' })], ['event', ev('read', T + 900)]);
  assert.equal(view(s, T + 1000).state, 'ready');
});

test('a summary written part way through is dropped when Claude carries on', () => {
  const s = run(['event', ev('prompt', T)], ['thought', thought(T + 10, { summary: SUM })], ['event', ev('shell', T + 900)]);
  assert.equal(view(s, T + 1000), null);
});

// The status line is read from a rebuilt screen, because Claude Code only redraws the characters that change.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createScreenReader, findStatusLine } from '../server/screen.mjs';

const ESC = String.fromCharCode(27);
const at = (row, col) => `${ESC}[${row};${col}H`;
const wait = ms => new Promise(r => setTimeout(r, ms));

test('finds the spinner line and ignores replies, hints and typed text', () => {
  assert.equal(findStatusLine(['● Reading… (2s · ↓ 999 tokens)', '✻ Forming… (2s · ↓ 25 tokens)', '  esc to interrupt']), '✻ Forming… (2s · ↓ 25 tokens)');
  assert.equal(findStatusLine(['  ✻ indented… (2s · ↓ 25 tokens)', '* A list item in a reply… and more words', '❯ type here…']), '');
  assert.equal(findStatusLine(['· Mulling…']), '· Mulling…');
});

test('reads the count when only the changed digits are redrawn', async () => {
  const seen = [];
  const reader = createScreenReader(s => seen.push(s), { cols: 80, rows: 10, everyMs: 5 });
  reader.write(at(5, 1) + '✻ Forming… (1s · ↓ 25 tokens)');
  await wait(30);
  // Only the glyph, the seconds and the digits are sent: columns 1, 13 and 20.
  reader.write(at(5, 1) + '✽' + at(5, 13) + '2' + at(5, 20) + '34');
  await wait(30);
  assert.equal(seen.at(-1).tokens, 34);
  assert.equal(seen.at(-1).seconds, 2);
  reader.dispose();
});

test('follows a resize, and never throws after being disposed', async () => {
  const seen = [];
  const reader = createScreenReader(s => seen.push(s), { cols: 20, rows: 6, everyMs: 5 });
  reader.resize(100, 10);
  reader.write(at(8, 1) + '✻ Forming… (running Stop hook · 11s · ↓ 1.1k tokens)');
  await wait(30);
  assert.equal(seen.at(-1).tokens, 1100);
  reader.dispose();
  assert.doesNotThrow(() => { reader.write('x'); reader.resize(10, 10); reader.dispose(); });
});

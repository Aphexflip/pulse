import test from 'node:test';
import assert from 'node:assert/strict';
import { parseThoughtLine, THOUGHT_CLIP, knowsThinkingFlag, thinkingArgs } from '../server/thoughts.mjs';

const line = (content, extra = {}) => JSON.stringify({ type: 'assistant', uuid: 'u1', timestamp: '2026-11-26T20:00:00.000Z', message: { id: 'm1', content }, ...extra });

test('a thinking summary becomes a thought, reply text becomes a note', () => {
  assert.deepEqual(parseThoughtLine(line([{ type: 'thinking', thinking: ' Weighing two fixes.\n\n', signature: 'x' }])),
    [{ key: 'u1:0', kind: 'thought', text: 'Weighing two fixes.', at: Date.parse('2026-11-26T20:00:00.000Z') }]);
  assert.equal(parseThoughtLine(line([{ type: 'text', text: 'Next I will test it.' }]))[0].kind, 'note');
});

test('empty thinking, tool calls, helpers, user lines and junk give nothing', () => {
  assert.deepEqual(parseThoughtLine(line([{ type: 'thinking', thinking: '', signature: 'x' }])), []);
  assert.deepEqual(parseThoughtLine(line([{ type: 'tool_use', name: 'Read', input: {} }])), []);
  assert.deepEqual(parseThoughtLine(line([{ type: 'text', text: 'helper' }], { isSidechain: true })), []);
  assert.deepEqual(parseThoughtLine(JSON.stringify({ type: 'user', message: { content: [{ type: 'text', text: 'hi' }] } })), []);
  assert.deepEqual(parseThoughtLine('{not json "thinking"'), []);
});

test('long text is clipped', () => {
  const [t] = parseThoughtLine(line([{ type: 'text', text: 'a'.repeat(5000) }]));
  assert.equal(t.text.length, THOUGHT_CLIP);
  assert.ok(t.text.endsWith('…'));
});

test('an older Claude Code that does not know the flag is started without it', () => {
  const says = flag => () => ({ stderr: "error: unknown option '" + flag + "'" });
  assert.equal(knowsThinkingFlag('claude', says('--claude-glass-probe')), true);
  assert.equal(knowsThinkingFlag('claude', says('--thinking-display')), false);
  assert.equal(knowsThinkingFlag('claude', () => ({ error: new Error('timed out') })), false);
  assert.deepEqual(thinkingArgs([], { isClaude: true, env: {}, supported: () => false }), []);
});

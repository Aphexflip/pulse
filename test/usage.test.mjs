// Measured usage comes from Claude Code's transcript. Only numbers may leave this reader.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createTranscriptReader, parseUsageLine } from '../server/usage.mjs';

const SECRET = 'SENTINEL-do-not-leak';
const line = (id, output, extra = {}) => JSON.stringify({
  type: 'assistant', timestamp: '2026-11-26T10:00:00.000Z', cwd: SECRET, ...extra,
  message: { id, content: [{ type: 'text', text: SECRET }], usage: { input_tokens: 2, output_tokens: output, cache_read_input_tokens: 100, cache_creation_input_tokens: 50 } },
}) + '\n';
const setup = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-glass-usage-'));
  const dir = path.join(root, 'proj'); fs.mkdirSync(dir);
  const got = [];
  return { root, dir, file: path.join(dir, 'sess.jsonl'), got, reader: createTranscriptReader({ root, onRequest: r => got.push(r) }) };
};

test('keeps the numbers and nothing else', () => {
  const rec = parseUsageLine(line('msg_1', 40));
  assert.ok(!JSON.stringify(rec).includes(SECRET));
  assert.deepEqual({ ...rec, id: 0, at: 0 }, { id: 0, at: 0, input: 2, output: 40, cacheRead: 100, cacheWrite: 50, otherInput: 0, otherOutput: 0, helper: false });
  assert.ok(!rec.id.includes('msg_1'), 'the id is hashed');
});

test('counts advisor-style extra model passes separately', () => {
  const raw = JSON.parse(line('m', 40));
  raw.message.usage.iterations = [{ type: 'message', input_tokens: 2, output_tokens: 40 }, { type: 'advisor_message', input_tokens: 900, output_tokens: 70 }];
  const rec = parseUsageLine(JSON.stringify(raw));
  assert.equal(rec.output, 40);
  assert.equal(rec.otherInput, 900);
  assert.equal(rec.otherOutput, 70);
});

test('ignores everything that is not a usage line', () => {
  for (const bad of ['', 'not json "usage"', '{"type":"user","message":{"usage":{}}}', '{"type":"assistant"}', 'null']) assert.equal(parseUsageLine(bad), null, bad);
});

test('reads only what is new, waits for half-written lines, and reports repeats only when they grow', async () => {
  const { file, got, reader } = setup();
  fs.writeFileSync(file, line('a', 8));
  assert.equal(reader.add(file), true);
  await reader.poll();
  fs.appendFileSync(file, line('a', 8) + line('a', 1990) + line('b', 5).slice(0, 30));
  await reader.poll();
  assert.deepEqual(got.map(r => r.output), [8, 1990]);
  fs.appendFileSync(file, line('b', 5).slice(30));
  await reader.poll();
  assert.deepEqual(got.map(r => r.output), [8, 1990, 5]);
});

test('includes helper (subagent) transcripts and marks them', async () => {
  const { dir, file, got, reader } = setup();
  fs.writeFileSync(file, line('a', 1));
  fs.mkdirSync(path.join(dir, 'sess', 'subagents'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'sess', 'subagents', 'agent-x.jsonl'), line('h', 7));
  reader.add(file);
  await reader.poll();
  assert.deepEqual(got.map(r => [r.output, r.helper]).sort(), [[1, false], [7, true]]);
});

test('refuses any path outside the Claude projects folder, and survives missing files', async () => {
  const { root, got, reader } = setup();
  const outside = path.join(os.tmpdir(), 'outside.jsonl');
  for (const bad of [outside, path.join(root, '..', 'x.jsonl'), path.join(root, 'proj', 'x.txt'), '', null, 42]) assert.equal(reader.add(bad), false, String(bad));
  assert.equal(reader.add(path.join(root, 'proj', 'not-yet.jsonl')), true);
  await assert.doesNotReject(reader.poll());
  assert.equal(got.length, 0);
});

test('multi-byte text split across two reads does not break the line', async () => {
  const { file, got, reader } = setup();
  const bytes = Buffer.from(line('a', 3, { note: '✻✻✻' }));
  const cut = bytes.indexOf(Buffer.from('✻')) + 1;
  fs.writeFileSync(file, bytes.subarray(0, cut));
  reader.add(file);
  await reader.poll();
  fs.appendFileSync(file, bytes.subarray(cut));
  await reader.poll();
  assert.deepEqual(got.map(r => r.output), [3]);
});

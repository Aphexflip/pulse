import test from 'node:test';
import assert from 'node:assert/strict';
import { narrate, explainCommand, relPath, clip } from '../server/narrate.mjs';

const pre = (tool, tool_input, extra = {}) => ({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input, cwd: 'C:\\proj', session_id: 'abcdef123456', ...extra });

test('Read becomes a plain sentence with a project-relative path', () => {
  const e = narrate(pre('Read', { file_path: 'C:\\proj\\src\\app.js' }));
  assert.equal(e.kind, 'read');
  assert.equal(e.target, 'src/app.js');
  assert.equal(e.text, 'Reading src/app.js to understand it');
  assert.equal(e.phase, 'start');
});

test('Edit carries a red/green diff', () => {
  const e = narrate(pre('Edit', { file_path: 'C:\\proj\\a.js', old_string: 'a\nb', new_string: 'c' }));
  assert.equal(e.kind, 'edit');
  assert.deepEqual(e.diff.map(d => d.sign + d.text), ['-a', '-b', '+c']);
});

test('diff is capped so a huge write cannot flood the page', () => {
  const e = narrate(pre('Write', { file_path: 'C:\\proj\\big.txt', content: 'x\n'.repeat(500) }));
  assert.ok(e.diff.length <= 40);
});

test('Bash is explained, not just echoed', () => {
  assert.match(narrate(pre('Bash', { command: 'git status' })).text, /checking what has changed/);
  assert.match(narrate(pre('Bash', { command: 'npm test' })).text, /running the tests/);
  assert.equal(explainCommand('frobnicate --now'), 'running a command');
});

test('PostToolUse reports done, and flags errors', () => {
  const e = narrate({ ...pre('Read', { file_path: 'C:\\proj\\a.js' }), hook_event_name: 'PostToolUse', tool_response: { is_error: true } });
  assert.equal(e.phase, 'end');
  assert.equal(e.failed, true);
  assert.equal(e.text, 'Read a.js');
});

test('prompt, stop and notification events', () => {
  assert.match(narrate({ hook_event_name: 'UserPromptSubmit', prompt: 'fix it' }).text, /You asked: “fix it”/);
  assert.equal(narrate({ hook_event_name: 'Stop' }).kind, 'done');
  assert.equal(narrate({ hook_event_name: 'Notification', message: 'needs input' }).text, 'needs input');
});

test('unknown or malformed payloads return null instead of throwing', () => {
  assert.equal(narrate(null), null);
  assert.equal(narrate('x'), null);
  assert.equal(narrate({ hook_event_name: 'SomethingNew' }), null);
  assert.doesNotThrow(() => narrate({ hook_event_name: 'PreToolUse', tool_name: 'Read' }));
});

test('helpers', () => {
  assert.equal(relPath('D:\\other\\x.js', 'C:\\proj'), 'D:/other/x.js');
  assert.equal(clip('abcdef', 4), 'abc…');
});

test('PostToolUseFailure for Bash is a failed end event with the real error', () => {
  const e = narrate({ hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'npm test' }, error: 'Exit code 3', prompt_id: 'p1', tool_use_id: 't1', duration_ms: 42, cwd: 'C:/proj', session_id: 'abcdef123456' });
  assert.equal(e.phase, 'end');
  assert.equal(e.failed, true);
  assert.equal(e.error, 'Exit code 3');
  assert.equal(e.promptId, 'p1');
  assert.equal(e.durationMs, 42);
  assert.equal(e.kind, 'shell');
  assert.equal(e.toolUseId, 't1');
  assert.match(e.text, /^Failed:/);
});

test('a failed Read keeps the file target', () => {
  const e = narrate({ hook_event_name: 'PostToolUseFailure', tool_name: 'Read', tool_input: { file_path: 'C:/proj/gone.txt' }, error: 'File does not exist.', cwd: 'C:/proj' });
  assert.equal(e.kind, 'read');
  assert.equal(e.target, 'gone.txt');
  assert.equal(e.failed, true);
});

test('start events carry promptId too', () => {
  assert.equal(narrate(pre('Read', { file_path: 'C:/proj/a.js' }, { prompt_id: 'p9' })).promptId, 'p9');
});

test('an interrupted tool call is Stopped, not a failure', () => {
  const e = narrate({ hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'npm test' }, error: 'Interrupted', is_interrupt: true, cwd: 'C:/proj' });
  assert.equal(e.interrupted, true);
  assert.equal(e.failed, false);
  assert.equal(e.phase, 'end');
  assert.match(e.text, /^Stopped:/);
  assert.equal(narrate({ hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'x' }, error: 'Exit code 1', is_interrupt: false }).interrupted, false);
});

test('only /clear marks a session start as cleared', () => {
  const start = source => narrate({ hook_event_name: 'SessionStart', source });
  assert.equal(start('clear').cleared, true);
  for (const other of ['startup', 'resume', 'compact', undefined]) assert.equal(start(other).cleared, false);
});

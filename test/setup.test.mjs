import test from 'node:test';
import assert from 'node:assert/strict';
import { addHooks, removeHooks } from '../bin/setup.mjs';

const HOOK = 'C:\\x\\hooks\\pulse-hook.mjs';

test('adds hooks and keeps everything else in the file', () => {
  const before = { model: 'sonnet', hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] }] } };
  const after = addHooks(before, HOOK);
  assert.equal(after.model, 'sonnet');
  assert.equal(after.hooks.PreToolUse.length, 2);
  assert.equal(after.hooks.PreToolUse[0].hooks[0].command, 'echo mine');
  assert.ok(after.hooks.Stop && after.hooks.PostToolUse && after.hooks.UserPromptSubmit);
  assert.equal(before.hooks.PreToolUse.length, 1, 'input is not mutated');
});

test('is idempotent', () => {
  const once = addHooks({}, HOOK);
  assert.deepEqual(addHooks(once, HOOK), once);
});

test('remove deletes only our hooks and restores the original', () => {
  const original = { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] } };
  assert.deepEqual(removeHooks(addHooks(original, HOOK)), original);
  assert.deepEqual(removeHooks(addHooks({}, HOOK)), {});
});

test('re-running on v0.1 hooks adds only PostToolUseFailure and keeps user hooks', () => {
  const v01 = addHooks({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] } }, HOOK);
  delete v01.hooks.PostToolUseFailure;
  const after = addHooks(v01, HOOK);
  assert.ok(after.hooks.PostToolUseFailure, 'failure hook added');
  assert.equal(after.hooks.PostToolUseFailure[0].matcher, '*');
  assert.equal(after.hooks.Stop.length, v01.hooks.Stop.length, 'Stop not duplicated');
  assert.equal(after.hooks.Stop[0].hooks[0].command, 'echo mine');
});

test('hooks installed under the old name are moved to the new one, not doubled', () => {
  const mine = { type: 'command', command: 'echo mine' };
  const old = { type: 'command', command: 'node "C:oldhookscodedock-hook.mjs"', timeout: 5 };
  const before = { hooks: { Stop: [{ hooks: [mine] }, { hooks: [old] }], PreToolUse: [{ matcher: '*', hooks: [old] }] } };
  const after = addHooks(before, HOOK);
  const commands = e => after.hooks[e].flatMap(g => g.hooks.map(h => h.command));
  assert.deepEqual(commands('Stop'), ['echo mine', `node "${HOOK}"`]);
  assert.deepEqual(commands('PreToolUse'), [`node "${HOOK}"`]);
  assert.deepEqual(removeHooks(before), { hooks: { Stop: [{ hooks: [mine] }] } }, 'remove also clears the old name');
});

test('a settings file saved with a byte order mark (as Notepad does) is still read', async () => {
  const { mkdtempSync, writeFileSync, readFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { execFileSync } = await import('node:child_process');
  const file = join(mkdtempSync(join(tmpdir(), 'cg-setup-')), 'settings.json');
  writeFileSync(file, '﻿{"model":"sonnet"}');
  execFileSync(process.execPath, ['bin/setup.mjs', '--write', '--settings', file], { stdio: 'pipe' });
  const out = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(out.model, 'sonnet');
  assert.ok(out.hooks.Stop);
});

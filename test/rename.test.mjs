// The rename from Claude Glass to Pulse must not break an existing install.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addHooks, removeHooks } from '../bin/setup.mjs';
import { homeDir } from '../server/env.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOOK = 'C:\\x\\hooks\\pulse-hook.mjs';

test('hooks installed as claude-glass-hook.mjs are moved to pulse-hook.mjs, not doubled', () => {
  const old = { type: 'command', command: 'node "C:\\old\\hooks\\claude-glass-hook.mjs"', timeout: 5 };
  const before = { hooks: { Stop: [{ hooks: [old] }] } };
  assert.deepEqual(addHooks(before, HOOK).hooks.Stop.flatMap(g => g.hooks.map(h => h.command)), [`node "${HOOK}"`]);
  assert.deepEqual(removeHooks(before), {});
});

test('the settings folder: PULSE_HOME, then CLAUDE_GLASS_HOME, then ~/.pulse unless only ~/.claude-glass exists', () => {
  const fresh = path.join(os.homedir(), '.pulse'), old = path.join(os.homedir(), '.claude-glass');
  assert.equal(homeDir({ PULSE_HOME: 'A', CLAUDE_GLASS_HOME: 'B' }), 'A');
  assert.equal(homeDir({ CLAUDE_GLASS_HOME: 'B' }), 'B');
  assert.equal(homeDir({}, () => false), fresh, 'a new install');
  assert.equal(homeDir({}, p => p === old), old, 'an upgrade keeps its folder');
  assert.equal(homeDir({}, () => true), fresh, 'both exist: the new one wins');
});

test('the old command, hook and shortcut files still exist and point at the new ones', () => {
  const read = f => fs.readFileSync(path.join(root, f), 'utf8');
  assert.match(read('bin/claude-glass.mjs'), /import '\.\/pulse\.mjs'/);
  assert.match(read('hooks/claude-glass-hook.mjs'), /import '\.\/pulse-hook\.mjs'/);
  assert.match(read('hooks/codedock-hook.mjs'), /import '\.\/pulse-hook\.mjs'/);
  assert.match(read('bin/start-claude-glass.cmd'), /start-pulse\.cmd/);
  assert.match(read('bin/demo-claude-glass.cmd'), /demo-pulse\.cmd/);
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.name, 'pulse');
  assert.deepEqual(pkg.bin, { pulse: 'bin/pulse.mjs', 'claude-glass': 'bin/claude-glass.mjs' });
});

// The status line feed carries the plan usage figures, mixed with private things. Only the figures may pass.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseStatus, existingStatusLine } from '../server/statusline.mjs';

const SECRET = 'SENTINEL-do-not-leak';
const full = {
  session_name: SECRET, cwd: SECRET, transcript_path: 'C:/t.jsonl', scratchpad_dir: SECRET, workspace: { repo: { name: SECRET } }, cost: { total_cost_usd: 1.23 },
  context_window: { context_window_size: 1000000, used_percentage: 6, current_usage: { input_tokens: 2 } },
  rate_limits: { five_hour: { used_percentage: 19, resets_at: 1795749600 }, seven_day: { used_percentage: 74, resets_at: 1795993200, note: SECRET } },
};

test('passes only the allowed numbers', () => {
  const s = parseStatus(full);
  assert.ok(!JSON.stringify({ limits: s.limits, context: s.context }).includes(SECRET));
  assert.deepEqual(s.limits, { fiveHour: { pct: 19, resetsAt: 1795749600 }, sevenDay: { pct: 74, resetsAt: 1795993200 }, spend: null });
  assert.deepEqual(s.context, { pct: 6, size: 1000000 });
  assert.equal(s.transcriptPath, 'C:/t.jsonl');
});

test('what is missing stays missing: no zeros are invented', () => {
  assert.deepEqual(parseStatus({}), { transcriptPath: null, limits: null, context: null });
  assert.equal(parseStatus({ context_window: { used_percentage: null, context_window_size: 200000 } }).context, null);
  assert.deepEqual(parseStatus({ rate_limits: { five_hour: { used_percentage: 0 } } }).limits, { fiveHour: { pct: 0, resetsAt: null }, sevenDay: null, spend: null });
  assert.equal(parseStatus({ rate_limits: { five_hour: { used_percentage: SECRET } } }).limits, null);
  assert.deepEqual(parseStatus(null), { transcriptPath: null, limits: null, context: null });
});

test('notices a status line you already have, so it is never replaced', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-glass-home-')), cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-glass-cwd-'));
  const opts = { cwd, configDir: path.join(home, '.claude'), managed: [] };
  assert.equal(existingStatusLine(opts), false);
  fs.mkdirSync(path.join(cwd, '.claude'));
  fs.writeFileSync(path.join(cwd, '.claude', 'settings.local.json'), '{"statusLine":{"type":"command","command":"x"}}');
  assert.equal(existingStatusLine(opts), true);
  fs.writeFileSync(path.join(cwd, '.claude', 'settings.local.json'), 'not json');
  assert.equal(existingStatusLine(opts), true, 'an unreadable settings file might hold one: leave it alone');
});

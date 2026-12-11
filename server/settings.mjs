// The dashboard's own few settings, kept in its settings folder. Anything missing or invalid falls back to the default.
import fs from 'node:fs';
import path from 'node:path';

const DEFAULTS = { summary: true, warnings: 'trial', pulse: true };
const VALID = {
  summary: v => typeof v === 'boolean',
  warnings: v => ['off', 'trial', 'on'].includes(v),
  pulse: v => typeof v === 'boolean',
};
const fileIn = dir => path.join(dir, 'settings.json');
const keep = source => Object.fromEntries(Object.entries(source && typeof source === 'object' ? source : {}).filter(([k, v]) => Object.hasOwn(VALID, k) && VALID[k](v)));

export function loadSettings(dir) {
  let saved = null;
  try { saved = JSON.parse(fs.readFileSync(fileIn(dir), 'utf8')); } catch { /* first run, or unreadable */ }
  return { ...DEFAULTS, ...keep(saved) };
}

export function saveSettings(dir, patch) {
  const next = { ...loadSettings(dir), ...keep(patch) };
  try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(fileIn(dir), JSON.stringify(next, null, 2)); } catch { /* then it lasts only until the next read */ }
  return next;
}

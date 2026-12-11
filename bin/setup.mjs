#!/usr/bin/env node
// Adds (or removes) the Pulse hooks in your Claude Code settings.
//   node bin/setup.mjs            show what would change (changes nothing)
//   node bin/setup.mjs --write    apply it (a backup is saved first)
//   node bin/setup.mjs --remove --write
//   --settings <file>             use another settings file (default: ~/.claude/settings.json)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const HOOK_FILE = 'pulse-hook.mjs';
const OLD_HOOK_FILES = ['codedock-hook.mjs', 'claude-glass-hook.mjs']; // earlier names: replaced on setup, cleared on remove
const EVENTS = [
  ['PreToolUse', '*'], ['PostToolUse', '*'], ['PostToolUseFailure', '*'],
  ['UserPromptSubmit'], ['Stop'], ['SubagentStop'], ['Notification'], ['SessionStart'],
];

const isOurs = h => typeof h?.command === 'string' && [HOOK_FILE, ...OLD_HOOK_FILES].some(f => h.command.includes(f));

export function hookCommand(hookPath) { return `node "${hookPath}"`; }

export function addHooks(settings, hookPath) {
  // Anything of ours that points somewhere else (the old name, or a folder that moved) is taken out and added again.
  const out = dropHooks(settings, h => isOurs(h) && h.command !== hookCommand(hookPath));
  out.hooks ||= {};
  for (const [event, matcher] of EVENTS) {
    const groups = (out.hooks[event] ||= []);
    if (groups.some(g => (g.hooks || []).some(isOurs))) continue;
    const group = { hooks: [{ type: 'command', command: hookCommand(hookPath), timeout: 5 }] };
    if (matcher) group.matcher = matcher;
    groups.push(group);
  }
  return out;
}

export function removeHooks(settings) {
  return dropHooks(settings, isOurs);
}

function dropHooks(settings, unwanted) {
  const out = structuredClone(settings || {});
  for (const event of Object.keys(out.hooks || {})) {
    out.hooks[event] = out.hooks[event]
      .map(g => ({ ...g, hooks: (g.hooks || []).filter(h => !unwanted(h)) }))
      .filter(g => g.hooks.length > 0);
    if (!out.hooks[event].length) delete out.hooks[event];
  }
  if (out.hooks && !Object.keys(out.hooks).length) delete out.hooks;
  return out;
}

function main(argv) {
  const arg = n => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null; };
  const file = arg('--settings') || path.join(os.homedir(), '.claude', 'settings.json');
  const write = argv.includes('--write'), remove = argv.includes('--remove');
  const hookPath = path.resolve(here, '..', 'hooks', HOOK_FILE);

  let current = {};
  if (fs.existsSync(file)) {
    try { current = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); }
    catch (e) { console.error(`Could not read ${file} as JSON (${e.message}). Nothing was changed.`); process.exit(1); }
  }
  const next = remove ? removeHooks(current) : addHooks(current, hookPath);
  const before = JSON.stringify(current), after = JSON.stringify(next);

  console.log(`Settings file: ${file}`);
  if (before === after) { console.log(remove ? 'Pulse hooks are not installed. Nothing to do.' : 'Pulse hooks are already installed. Nothing to do.'); return; }
  const events = EVENTS.map(e => e[0]).join(', ');
  console.log(remove ? 'Will remove the Pulse hooks.' : `Will add a Pulse hook for: ${events}.\nThe hook only sends a copy of each event to http://127.0.0.1 on this computer. It never changes what Claude does.`);
  if (!write) { console.log('\nThis was a preview. Run again with --write to apply it.'); return; }
  if (fs.existsSync(file)) { const bak = `${file}.pulse-backup-${Date.now()}`; fs.copyFileSync(file, bak); console.log(`Backup saved: ${bak}`); }
  else fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(next, null, 2) + '\n');
  console.log('Done. Start a new Claude Code session for the hooks to take effect.');
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main(process.argv.slice(2));

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// Settings from the environment. The new PULSE_* name is read first, then the older CLAUDE_GLASS_* one, so existing
// shortcuts and scripts keep working. An empty value counts as not set.
export function envVar(name, env = process.env) {
  return env['PULSE_' + name] || env['CLAUDE_GLASS_' + name] || undefined;
}

const KEYS = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'];
/**
 * How the terminal treats an Anthropic API key in the environment. Claude Code chooses how it signs in; the dashboard
 * passes the environment on unchanged and only says so when a key is there, because a key can make the session bill
 * the API instead of a subscription. STRIP_API_KEY=1 removes the keys from this dashboard's terminals, as earlier
 * versions did by default. Returns the notice to show in the terminal, or null.
 */
export function apiKeyPolicy(env) {
  const present = KEYS.filter(k => env[k]);
  if (!present.length) return null;
  if (envVar('STRIP_API_KEY', env)) { for (const k of present) delete env[k]; return null; }
  return `Note from the dashboard: ${present.join(' and ')} is set, so Claude Code may bill the API instead of your subscription. Set PULSE_STRIP_API_KEY=1 to leave it out of the terminal.`;
}

// Where Pulse keeps its files. PULSE_HOME first, then the original name. With neither set, ~/.pulse, unless only
// the folder from before the rename (~/.claude-glass) exists: then that one, so an upgrade keeps its settings.
export function homeDir(env = process.env, exists = fs.existsSync) {
  const set = env.PULSE_HOME || env.CLAUDE_GLASS_HOME;
  if (set) return set;
  const fresh = path.join(os.homedir(), '.pulse'), old = path.join(os.homedir(), '.claude-glass');
  return !exists(fresh) && exists(old) ? old : fresh;
}

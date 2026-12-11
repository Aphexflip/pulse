// Claude Code hands its status line command a JSON summary of the session. Pulse gives its OWN terminal
// a silent status line to receive the plan usage and context figures. Everything else in it is dropped here.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const num = v => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const usageWindow = w => { const pct = num(w?.used_percentage); return pct === null ? null : { pct, resetsAt: num(w.resets_at) }; };

/** {transcriptPath, limits, context}. transcriptPath is for the server only and is never sent to a page. */
export function parseStatus(body) {
  const b = body && typeof body === 'object' ? body : {};
  const limits = { fiveHour: usageWindow(b.rate_limits?.five_hour), sevenDay: usageWindow(b.rate_limits?.seven_day), spend: usageWindow(b.rate_limits?.spend_limit) };
  const pct = num(b.context_window?.used_percentage);
  const model = typeof b.model?.display_name === 'string' ? b.model.display_name.slice(0, 40) : null;
  return {
    ...(model && { model }),
    transcriptPath: typeof b.transcript_path === 'string' ? b.transcript_path : null,
    limits: limits.fiveHour || limits.sevenDay || limits.spend ? limits : null,
    context: pct === null ? null : { pct, size: num(b.context_window.context_window_size) },
  };
}

const MANAGED = process.platform === 'win32' ? ['C:/Program Files/ClaudeCode/managed-settings.json']
  : process.platform === 'darwin' ? ['/Library/Application Support/ClaudeCode/managed-settings.json'] : ['/etc/claude-code/managed-settings.json'];

/** True if any settings file already sets a status line (or cannot be read, so it might). */
export function existingStatusLine({ cwd, configDir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), managed = MANAGED }) {
  const candidates = [path.join(configDir, 'settings.json'), path.join(cwd, '.claude', 'settings.json'), path.join(cwd, '.claude', 'settings.local.json'), ...managed];
  return candidates.some(file => {
    let text; try { text = fs.readFileSync(file, 'utf8'); } catch { return false; }
    try { return !!JSON.parse(text)?.statusLine; } catch { return true; }
  });
}

/** Writes the settings file passed to `claude --settings` and returns its path. */
export function writeStatusSettings(stateDir, scriptPath) {
  const file = path.join(stateDir, 'statusline-settings.json');
  fs.mkdirSync(stateDir, { recursive: true });
  const script = scriptPath.split(path.sep).join('/');
  fs.writeFileSync(file, JSON.stringify({ statusLine: { type: 'command', command: `node "${script}"` } }, null, 2));
  return file;
}

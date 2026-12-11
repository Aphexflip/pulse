import { spawnSync, spawn } from 'node:child_process';
import { envVar } from './env.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { parseSummary } from './summary.mjs';

// What the thinking panel shows from Claude Code's transcript: its thinking summaries and its own reply text.
// This text is private. It goes only to the dock page: never to the stream view, never into a recording.
export const THOUGHT_CLIP = 600;

/** One transcript line -> [{key, kind: 'thought'|'note', text, at}]. Helpers and everything else give nothing. */
export function parseThoughtLine(line) {
  if (!line.includes('"assistant"')) return [];
  let o; try { o = JSON.parse(line); } catch { return []; }
  if (o?.type !== 'assistant' || o.isSidechain === true || !Array.isArray(o.message?.content)) return [];
  const at = Date.parse(o.timestamp), id = o.uuid || o.message.id;
  const out = [];
  o.message.content.forEach((c, i) => {
    const kind = c?.type === 'thinking' ? 'thought' : c?.type === 'text' ? 'note' : null;
    const raw = kind === 'thought' ? c.thinking : kind === 'note' ? c.text : null;
    const whole = typeof raw === 'string' ? raw.trim() : '';
    if (!whole) return;
    // Read the summary from the whole reply, before clipping: it sits at the very end.
    const found = kind === 'note' ? parseSummary(whole) : null;
    const text = found ? found.before : whole;
    const item = { key: `${id}:${i}`, kind, at: Number.isFinite(at) ? at : null, text: text.length > THOUGHT_CLIP ? text.slice(0, THOUGHT_CLIP - 1) + '…' : text };
    if (found) item.summary = { did: found.did, todo: found.todo };
    else if (kind === 'note') item.tail = whole.slice(-300);
    out.push(item);
  });
  return out;
}

/** Claude Code leaves thinking text empty unless asked. CLAUDE_GLASS_NO_THINKING=1 keeps it that way. */
export function thinkingArgs(args, { isClaude, env = process.env, supported = () => true }) {
  if (!isClaude || envVar('NO_THINKING', env) || args.includes('--thinking-display') || !supported()) return args;
  return [...args, '--thinking-display', 'summarized'];
}

const PROBE = '--claude-glass-probe';
// No prompt and no print mode: even a Claude Code that ignored unknown options would only print its version.
const PROBE_ARGS = ['--thinking-display', 'summarized', PROBE, '--version'];
const PROBE_OPTS = { encoding: 'utf8', input: '', timeout: 15_000, windowsHide: true };
const understood = r => String(r?.stderr || '').includes(`unknown option '${PROBE}'`);

/**
 * An unknown option stops Claude Code from starting, and --help does not list this one. So ask with a made-up option
 * after it: whichever the parser rejects first tells us. It stops at argument parsing, so nothing is sent anywhere.
 * Synchronous form, kept for callers that need an answer at once. The server uses probeThinkingFlag.
 */
export function knowsThinkingFlag(command, run = spawnSync) {
  return understood(run(command, PROBE_ARGS, PROBE_OPTS));
}

function spawnAsync(command, args, opts) {
  return new Promise(resolve => {
    let stderr = '', child;
    try { child = spawn(command, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] }); } catch (error) { resolve({ error }); return; }
    const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } }, opts.timeout);
    child.stderr.on('data', d => { if (stderr.length < 8192) stderr += d; });
    child.on('error', error => { clearTimeout(timer); resolve({ error, stderr }); });
    child.on('close', () => { clearTimeout(timer); resolve({ stderr }); });
  });
}

/**
 * The same question without blocking: the server keeps serving hooks and pages while Claude Code answers.
 * The answer is kept per build of the command (its path, size and date), so later starts ask nothing.
 */
export async function probeThinkingFlag(command, { stateDir = null, run = spawnAsync } = {}) {
  let key = null, cache = {};
  const file = stateDir ? path.join(stateDir, 'probe-cache.json') : null;
  try { const st = fs.statSync(command); key = `${path.resolve(command)}|${st.size}|${Math.round(st.mtimeMs)}`; } catch { /* not a file we can stat: ask every time */ }
  if (file && key) {
    try { cache = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { cache = {}; }
    if (typeof cache[key] === 'boolean') return cache[key];
  }
  const answer = understood(await run(command, PROBE_ARGS, PROBE_OPTS));
  if (file && key) {
    try { fs.mkdirSync(stateDir, { recursive: true }); fs.writeFileSync(file, JSON.stringify({ ...cache, [key]: answer })); } catch { /* then it asks again next time */ }
  }
  return answer;
}

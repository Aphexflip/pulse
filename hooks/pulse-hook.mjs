// Claude Code hook: forwards each event to the local Pulse dashboard. It must never get in Claude's way,
// so every failure path exits 0 quietly and the whole thing gives up after about a second.
// It forwards only what the dashboard uses: a tool's result (file contents, command output) is dropped here,
// keeping only whether it failed, and long strings are clipped, so an event can never be too big to deliver.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const done = () => process.exit(0);
setTimeout(done, 1500).unref();

// PULSE_HOME first, then the original name, so both new and existing installs find their dashboard.
const home = process.env.PULSE_HOME || process.env.CLAUDE_GLASS_HOME || (() => {
  const fresh = path.join(os.homedir(), '.pulse'), old = path.join(os.homedir(), '.claude-glass');
  return !fs.existsSync(fresh) && fs.existsSync(old) ? old : fresh; // same rule as homeDir() in server/env.mjs
})();
let runtime;
try { runtime = JSON.parse(fs.readFileSync(path.join(home, 'runtime.json'), 'utf8')); } catch { done(); }

const CLIP = 8000;          // long enough for the diff preview and the error signature
const MAX_SEND = 200 * 1024; // the dashboard accepts up to 256 KB
const clip = v => (typeof v === 'string' && v.length > CLIP ? v.slice(0, CLIP) + '…' : v);

function compact(hook) {
  if (!hook || typeof hook !== 'object') return hook;
  const out = {};
  for (const [k, v] of Object.entries(hook)) {
    if (k === 'tool_response') { if (v && typeof v === 'object' && v.is_error === true) out.tool_response = { is_error: true }; continue; }
    if (k === 'tool_input' && v && typeof v === 'object') {
      out.tool_input = Object.fromEntries(Object.entries(v).map(([a, b]) => [a, Array.isArray(b) ? b.slice(0, 50).map(e => (e && typeof e === 'object' ? Object.fromEntries(Object.entries(e).map(([x, y]) => [x, clip(y)])) : clip(e))) : clip(b)]));
      continue;
    }
    out[k] = clip(v);
  }
  return out;
}

// Still too big (an enormous edit list, say): keep the fields that drive the dashboard's state, and say so.
const KEEP = ['hook_event_name', 'session_id', 'transcript_path', 'cwd', 'prompt_id', 'tool_name', 'tool_use_id', 'duration_ms', 'is_interrupt', 'error', 'source', 'message', 'tool_response'];
function envelope(hook) {
  const out = { truncated: true };
  for (const k of KEEP) if (hook[k] !== undefined) out[k] = typeof hook[k] === 'string' ? hook[k].slice(0, 2000) : hook[k];
  return out;
}

function prepare(raw) {
  let hook;
  try { hook = JSON.parse(raw.toString('utf8')); } catch { return null; }
  let body = Buffer.from(JSON.stringify(compact(hook)));
  if (body.length > MAX_SEND) body = Buffer.from(JSON.stringify(envelope(compact(hook))));
  return body;
}

const chunks = [];
process.stdin.on('data', c => chunks.push(c));
// If the dashboard that wrote these details has gone, something else may be on its port now: send it nothing.
const gone = pid => { try { process.kill(pid, 0); return false; } catch (e) { return e.code !== 'EPERM'; } };
process.stdin.on('end', () => {
  const raw = Buffer.concat(chunks);
  if (!raw.length || !runtime || (runtime.pid && gone(runtime.pid))) return done();
  const body = prepare(raw);
  if (!body) return done();
  const session = process.env.PULSE_SESSION || process.env.CLAUDE_GLASS_SESSION || '';
  const req = http.request({ host: '127.0.0.1', port: runtime.port, path: '/event', method: 'POST', timeout: 800,
    headers: { 'content-type': 'application/json', 'content-length': body.length, 'x-claude-glass-token': runtime.token, 'x-claude-glass-session': session } }, res => { res.resume(); res.on('end', done); });
  req.on('error', done); req.on('timeout', () => { req.destroy(); done(); });
  req.end(body);
});
process.stdin.on('error', done);

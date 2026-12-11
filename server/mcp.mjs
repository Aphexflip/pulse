// MCP servers per Claude Code session: what each session itself reported, what the config files list, and
// (only when the owner clicks) a separate `claude mcp list` check. Nothing here starts on a timer, asks a model,
// signs in, reconnects, or keeps any address, header, environment value, argument or raw configuration.
//
// Where the session's own state comes from: Claude Code writes `deferred_tools_delta` and `mcp_instructions_delta`
// attachments into the session transcript. They list the servers that are pending, need sign-in or failed, and the
// tools and instructions of the servers that connected. This format is not documented and may change; when it
// is missing the window says "unknown", never "connected". Checked against Claude Code 2.1.339.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { looksSecret } from '../core/secrets.mjs';

export const STATES = ['connected', 'connecting', 'auth', 'failed', 'disconnected', 'configured', 'disabled', 'unknown', 'stale'];
export const MAX_SERVERS = 100;
const MAX_NAME = 80;

/** Claude Code's tool prefix for a server: `claude.ai Gmail` -> `claude_ai_Gmail` (tools are `mcp__<that>__<tool>`). */
export const serverKey = name => String(name ?? '').replace(/[^a-zA-Z0-9_-]/g, '_');

/** A server name made safe to show: printable, short, and never something that looks like a key. */
export function cleanName(name) {
  const s = String(name ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, MAX_NAME);
  if (!s) return null;
  return looksSecret(s) ? 'hidden name' : s;
}

/**
 * An error made safe to show: no addresses, paths, JSON bodies, request ids or key-like text. At most 120 chars.
 * What is left is the kind of failure ("HTTP 410", "Connection closed"), which is what the owner can act on.
 */
export function cleanError(text) {
  let s = String(text ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ');
  s = s.replace(/\{[\s\S]*$/, ' ')                        // a JSON body and everything after it
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, 'an address') // URLs of any scheme
    .replace(/\b(?:[A-Za-z]:)?[\\/](?:[^\s\\/]+[\\/])+[^\s]*/g, 'a path')
    .replace(/\b(?:req|request|trace|id)[_-]?[A-Za-z0-9]{8,}\b/gi, '')
    .replace(/\b[\w.-]+@[\w.-]+\.\w+\b/g, 'an email')
    .replace(/\s+/g, ' ').replace(/[\s:;,-]+$/, '').trim();
  if (!s) return null;
  if (looksSecret(s)) return 'details hidden';
  return s.length > 120 ? s.slice(0, 119) + '…' : s;
}

// A server that needs sign-in offers only these two tools. They are not a sign of a working connection.
export const isAuthTool = tool => /__(?:authenticate|complete_authentication)$/.test(String(tool ?? ''));
const serverOfTool = tool => { const m = /^mcp__(.+?)__/.exec(String(tool ?? '')); return m ? m[1] : null; };

/**
 * One transcript line -> a report, or null. Only the attachment types above are read; everything else in the
 * line (and every other line) is ignored without being kept.
 */
export function parseMcpLine(text) {
  const s = String(text ?? '');
  // Only the two attachment types are parsed; MCP tool calls and their (sometimes large) results are skipped unread.
  if (!s.includes('deferred_tools_delta') && !s.includes('mcp_instructions_delta')) return null;
  let o; try { o = JSON.parse(s); } catch { return null; }
  const a = o?.attachment;
  if (!a || typeof a !== 'object') return null;
  const at = Date.parse(o.timestamp);
  const names = v => (Array.isArray(v) ? v.filter(x => typeof x === 'string') : []);
  if (a.type === 'mcp_instructions_delta') {
    return { kind: 'instructions', at: Number.isFinite(at) ? at : null, added: names(a.addedNames), removed: names(a.removedNames) };
  }
  if (a.type !== 'deferred_tools_delta') return null;
  const tools = list => { const m = new Map(); for (const t of names(list)) { const k = serverOfTool(t); if (k) { if (!m.has(k)) m.set(k, []); m.get(k).push(t); } } return m; };
  const has = k => Array.isArray(a[k]);
  return {
    kind: 'tools', at: Number.isFinite(at) ? at : null,
    added: tools(a.addedNames), removed: tools(a.removedNames),
    // These three are the session's whole current list each time; a list that is absent is "not told", not empty.
    pending: has('pendingMcpServers') ? names(a.pendingMcpServers) : null,
    needsAuth: has('needsAuthMcpServers') ? names(a.needsAuthMcpServers) : null,
    failed: has('failedMcpServers') ? a.failedMcpServers.filter(f => f && typeof f.name === 'string').map(f => ({
      name: f.name, code: /^[A-Za-z0-9_-]{1,12}$/.test(String(f.errorCode ?? '')) ? String(f.errorCode) : null,
      error: cleanError(f.error), willRetry: typeof f.willRetry === 'string' && /^[a-z_]{1,20}$/.test(f.willRetry) ? f.willRetry : null,
    })) : null,
  };
}

/** Where a server name says it comes from, for names that are only seen at run time. */
export function scopeOfName(name) {
  const s = String(name ?? '');
  if (s.startsWith('claude.ai ') || s.startsWith('claude_ai_')) return 'claude.ai';
  if (s.startsWith('plugin:') || s.startsWith('plugin_')) return 'plugin';
  return null;
}

/** A readable name for a server only known by its tool prefix: `claude_ai_Gmail` -> `claude.ai Gmail`. */
export function nameOfKey(key) {
  const k = String(key ?? '');
  if (k.startsWith('claude_ai_')) return 'claude.ai ' + k.slice(10).replace(/_/g, ' ');
  if (k.startsWith('plugin_')) return 'plugin:' + k.slice(7).replace('_', ':');
  return k;
}

/** The status of one server in one session. Config files and use alone never make a server "connected". */
function statusOf(e) {
  if (e.failed) return 'failed';
  if (e.auth) return 'auth';
  if (e.pending) return 'connecting';
  if (e.tools.size || e.instructions) return 'connected';
  if (e.authTools.size) return 'auth'; // it offers only its sign-in tools
  if (e.everConnected) return 'disconnected';
  return 'unknown';
}

/**
 * Every session's servers. `startedAt` is when this dashboard started the session's terminal: a report older than
 * that came from an earlier run of a resumed conversation and shows as stale, as does every server of a session
 * whose terminal has ended.
 */
export function createMcpState({ now = Date.now } = {}) {
  const sessions = new Map(); // tab -> {startedAt, endedAt, reportedAt, servers: Map(key -> entry)}

  const session = tab => {
    let s = sessions.get(tab);
    if (!s) { s = { startedAt: null, endedAt: null, reportedAt: null, servers: new Map() }; sessions.set(tab, s); }
    return s;
  };
  const entry = (s, key, name) => {
    let e = s.servers.get(key);
    if (!e) {
      if (s.servers.size >= MAX_SERVERS) return null;
      e = { key, name: null, tools: new Set(), authTools: new Set(), instructions: false, pending: false, auth: false, failed: null, everConnected: false, verifiedAt: null, activityAt: null };
      s.servers.set(key, e);
    }
    if (name && (!e.name || e.name === e.key)) e.name = cleanName(name);
    return e;
  };

  function start(tab, at = now()) { const s = session(tab); s.startedAt = at; s.endedAt = null; }
  function end(tab, at = now()) { const s = sessions.get(tab); if (s) s.endedAt = at; }
  function forget(tab) { sessions.delete(tab); }

  /** Applies one parsed transcript report. Returns true if anything a page shows changed. */
  function apply(tab, rec) {
    if (!tab || !rec) return false;
    const s = session(tab), at = rec.at ?? now();
    s.reportedAt = Math.max(s.reportedAt ?? 0, at);
    const touch = e => { if (e) e.verifiedAt = Math.max(e.verifiedAt ?? 0, at); return e; };
    if (rec.kind === 'instructions') {
      for (const n of rec.added) { const e = touch(entry(s, serverKey(n), n)); if (e) { e.instructions = true; e.everConnected = true; } }
      for (const n of rec.removed) { const e = touch(entry(s, serverKey(n), n)); if (e) e.instructions = false; }
      return true;
    }
    for (const [k, list] of rec.added) {
      const e = touch(entry(s, k, null)); if (!e) continue;
      for (const t of list) (isAuthTool(t) ? e.authTools : e.tools).add(t);
      if (e.tools.size) e.everConnected = true;
    }
    for (const [k, list] of rec.removed) { const e = touch(entry(s, k, null)); if (e) for (const t of list) { e.tools.delete(t); e.authTools.delete(t); } }
    const listed = (names, field, value) => {
      if (!names) return;
      const keys = new Set();
      for (const n of names) { const name = typeof n === 'string' ? n : n.name; const e = touch(entry(s, serverKey(name), name)); if (e) { e[field] = value(n); keys.add(e.key); } }
      for (const e of s.servers.values()) if (!keys.has(e.key) && e[field]) { e[field] = field === 'failed' ? null : false; touch(e); }
    };
    listed(rec.pending, 'pending', () => true);
    listed(rec.needsAuth, 'auth', () => true);
    listed(rec.failed, 'failed', f => ({ code: f.code, error: f.error, willRetry: f.willRetry }));
    return true;
  }

  /** Marks a server as just used by a tool call. Use is shown as activity only, never as a health check. */
  function activity(tab, tool, at = now()) {
    const k = serverOfTool(tool);
    if (!tab || !k) return null;
    const s = session(tab), known = s.servers.has(k);
    const e = entry(s, k, null);
    if (e) e.activityAt = at;
    return e ? { key: k, created: !known } : null;
  }

  /**
   * The rows a page shows for one session: its own reports merged with the configured servers (`config`, from
   * discoverConfig) and the last manual probe (`probe`, from runProbe), each kept apart and labelled.
   */
  function view(tab, { config = null, probe = null } = {}) {
    const s = sessions.get(tab) || { startedAt: null, endedAt: null, reportedAt: null, servers: new Map() };
    const rows = new Map();
    for (const e of s.servers.values()) {
      let status = statusOf(e);
      const old = s.endedAt != null || (s.startedAt != null && e.verifiedAt != null && e.verifiedAt < s.startedAt);
      rows.set(e.key, {
        key: e.key, name: e.name || nameOfKey(e.key), status: old && status !== 'unknown' ? 'stale' : status, was: old ? status : null, source: 'session',
        scope: scopeOfName(e.name || e.key), transport: null, tools: e.tools.size || null, verifiedAt: e.verifiedAt, activityAt: e.activityAt,
        error: e.failed ? e.failed.error : null, errorCode: e.failed ? e.failed.code : null, willRetry: e.failed ? e.failed.willRetry : null,
      });
    }
    for (const c of config?.servers || []) {
      const k = serverKey(c.name), r = rows.get(k);
      if (r) { if (r.name === nameOfKey(r.key)) r.name = c.name; r.scope = r.scope || c.scope; r.transport = c.transport; if (r.status === 'unknown') r.status = c.disabled ? 'disabled' : 'configured'; continue; }
      if (rows.size >= MAX_SERVERS) break;
      rows.set(k, { key: k, name: c.name, status: c.disabled ? 'disabled' : 'configured', was: null, source: 'config', scope: c.scope, transport: c.transport, tools: null, verifiedAt: null, activityAt: null, error: null, errorCode: null, willRetry: null });
    }
    for (const p of probe?.servers || []) {
      const k = serverKey(p.name);
      let r = rows.get(k);
      if (!r) {
        if (rows.size >= MAX_SERVERS) break;
        r = { key: k, name: p.name, status: 'unknown', was: null, source: 'probe', scope: scopeOfName(p.name), transport: null, tools: null, verifiedAt: null, activityAt: null, error: null, errorCode: null, willRetry: null };
        rows.set(k, r);
      }
      if (r.name === nameOfKey(r.key)) r.name = p.name; // the probe knows the real spelling
      r.probe = { status: p.status, error: p.error, at: probe.at };
    }
    const list = [...rows.values()].sort((a, b) => STATES.indexOf(a.status) - STATES.indexOf(b.status) || a.name.localeCompare(b.name));
    return {
      tab, startedAt: s.startedAt, endedAt: s.endedAt, reportedAt: s.reportedAt,
      connected: list.filter(r => r.status === 'connected').length, total: list.length, servers: list,
    };
  }

  const tabs = () => [...sessions.keys()];
  const stats = () => ({ sessions: sessions.size, servers: [...sessions.values()].reduce((n, s) => n + s.servers.size, 0) });
  return { start, end, forget, apply, activity, view, tabs, stats };
}

// ---------- configured servers (names, scope and transport only) ----------

const transportOf = v => (v && typeof v === 'object'
  ? (['stdio', 'http', 'sse', 'ws', 'sdk'].includes(v.type) ? v.type : typeof v.command === 'string' ? 'stdio' : typeof v.url === 'string' ? 'http' : null)
  : null);
const sameDir = (a, b) => { const n = p => path.resolve(String(p)).replace(/\\/g, '/').replace(/\/+$/, ''); return process.platform === 'win32' ? n(a).toLowerCase() === n(b).toLowerCase() : n(a) === n(b); };
const strings = v => (Array.isArray(v) ? v.filter(x => typeof x === 'string') : []);

function readJson(file, cache) {
  let st; try { st = fs.statSync(file); } catch { cache.delete(file); return null; }
  const hit = cache.get(file);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.data;
  // ~/.claude.json can be several MB. Read only when it changed; parse failures count as "no file".
  let data = null; try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { data = null; }
  cache.set(file, { mtimeMs: st.mtimeMs, size: st.size, data });
  return data;
}

/**
 * The servers the config files list for `cwd`: user (~/.claude.json), local (that file's entry for this folder)
 * and project (<cwd>/.mcp.json), with the disabled lists from those and from the settings files. Only the name,
 * scope, transport and whether it is disabled leave this function. A listed server is "configured", never
 * "connected", until a session reports it.
 */
export function createConfigReader({ cwd, home = os.homedir(), claudeDir = process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude') } = {}) {
  const cache = new Map();
  return function discoverConfig() {
    const servers = new Map(), disabled = new Set(), enabled = new Set();
    const add = (obj, scope) => {
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
      for (const [name, v] of Object.entries(obj)) {
        const clean = cleanName(name);
        if (clean && servers.size < MAX_SERVERS) servers.set(serverKey(name), { name: clean, scope, transport: transportOf(v), disabled: false });
      }
    };
    const user = readJson(path.join(home, '.claude.json'), cache);
    add(user?.mcpServers, 'user');
    const projects = user?.projects && typeof user.projects === 'object' ? user.projects : {};
    const mine = Object.entries(projects).find(([dir]) => sameDir(dir, cwd))?.[1];
    if (mine && typeof mine === 'object') {
      add(mine.mcpServers, 'local');
      strings(mine.disabledMcpServers).forEach(n => disabled.add(serverKey(n)));
      strings(mine.disabledMcpjsonServers).forEach(n => disabled.add(serverKey(n)));
      strings(mine.enabledMcpjsonServers).forEach(n => enabled.add(serverKey(n)));
    }
    const project = readJson(path.join(cwd, '.mcp.json'), cache);
    const projectNames = project?.mcpServers && typeof project.mcpServers === 'object' ? Object.keys(project.mcpServers) : [];
    add(project?.mcpServers, 'project');
    let allProject = false;
    for (const f of [path.join(claudeDir, 'settings.json'), path.join(cwd, '.claude', 'settings.json'), path.join(cwd, '.claude', 'settings.local.json')]) {
      const s = readJson(f, cache);
      if (!s || typeof s !== 'object') continue;
      strings(s.disabledMcpjsonServers).forEach(n => disabled.add(serverKey(n)));
      strings(s.enabledMcpjsonServers).forEach(n => enabled.add(serverKey(n)));
      if (s.enableAllProjectMcpServers === true) allProject = true;
    }
    for (const k of disabled) { const v = servers.get(k); if (v) v.disabled = true; }
    // A project server that was never approved is not loaded by Claude Code either: show it as disabled until it is.
    if (!allProject) for (const n of projectNames) { const k = serverKey(n), v = servers.get(k); if (v && !enabled.has(k)) v.disabled = true; }
    return { at: Date.now(), servers: [...servers.values()] };
  };
}

// ---------- the manual probe: `claude mcp list` ----------

const PROBE_STATUS = [
  [/^✔|^✓|connected$/i, 'connected'],
  [/needs authentication|auth/i, 'auth'],
  [/^✘|^✗|failed/i, 'failed'],
  [/not configured/i, 'disabled'],
  [/pending|connecting/i, 'connecting'],
];

/**
 * `claude mcp list` output -> [{name, status, error}]. Each line is "<name>: <command or address> - <status>".
 * Only the name and the status are kept; the command or address between them is dropped unread.
 * Lines that do not fit are skipped.
 */
export function parseProbe(text) {
  const out = [];
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    const colon = line.indexOf(': '), dash = line.lastIndexOf(' - ');
    if (colon <= 0 || dash <= colon) continue;
    const name = cleanName(line.slice(0, colon));
    let tail = line.slice(dash + 3).trim(), detail = null;
    const cut = tail.search(/ — | -- /);
    if (cut >= 0) { detail = tail.slice(cut + 3); tail = tail.slice(0, cut).trim(); }
    const hit = PROBE_STATUS.find(([re]) => re.test(tail));
    if (!name || !hit) continue;
    if (out.length < MAX_SERVERS) out.push({ name, status: hit[1], error: hit[1] === 'failed' ? cleanError(detail) : null });
  }
  return out;
}

function spawnProbe(command, args, { cwd, env, timeout }) {
  return new Promise(resolve => {
    let stdout = '', child, done = false;
    const finish = r => { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
    try { child = spawn(command, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], shell: false }); } catch (error) { finish({ error }); return; }
    const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } finish({ error: Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }) }); }, timeout);
    child.stdout.on('data', d => { if (stdout.length < 256 * 1024) stdout += d; });
    child.on('error', error => finish({ error }));
    child.on('close', code => finish({ stdout, code }));
  });
}

/**
 * Runs `claude mcp list` once. This is a separate check from a separate process, so its answer says whether the
 * servers can be reached from this folder now, not what any running session has. It asks no model and uses no
 * tokens, but it does start every configured server briefly, which is why it runs only when the owner asks.
 */
export async function runProbe({ command = 'claude', cwd, env = process.env, run = spawnProbe, timeout = 60_000 } = {}) {
  const at = Date.now();
  const clean = { ...env }; delete clean.ANTHROPIC_API_KEY; delete clean.ANTHROPIC_AUTH_TOKEN;
  const r = await run(command, ['mcp', 'list'], { cwd, env: clean, timeout });
  if (r?.error) {
    const code = r.error.code;
    return { at, ok: false, servers: [], problem: code === 'ENOENT' ? 'missing-cli' : code === 'ETIMEDOUT' ? 'timeout' : 'failed' };
  }
  const servers = parseProbe(r?.stdout);
  if (!servers.length && !/no mcp servers/i.test(String(r?.stdout ?? ''))) return { at, ok: false, servers: [], problem: 'unreadable' };
  return { at, ok: true, servers, problem: null };
}

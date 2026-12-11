// Who is the Claude process talking to? Read from Windows itself: the live TCP connections of the terminal's
// process and everything it started. Nothing is sent anywhere, and no city is shown because working one out
// needs a location database. Short-lived connections can come and go between two looks.
import { execFile } from 'node:child_process';
import dns from 'node:dns/promises';
import { systemExe } from './system.mjs';

// Public names we can label an address with by looking the NAME up (never the other way round).
export const KNOWN_HOSTS = ['api.anthropic.com', 'console.anthropic.com', 'statsig.anthropic.com', 'claude.ai', 'github.com', 'api.github.com', 'registry.npmjs.org'];
const SHOWN_STATES = new Set(['ESTABLISHED', 'SYN_SENT']);

export function splitHostPort(s) {
  const m = /^\[?([^\]]+?)\]?:(\d+)$/.exec(String(s ?? ''));
  return m ? { ip: m[1], port: Number(m[2]) } : null;
}

/** TCP rows of `netstat -ano`: {local, remote, state, pid}. Everything else is ignored. */
export function parseNetstat(text) {
  const rows = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const m = /^\s*TCP\s+(\S+)\s+(\S+)\s+([A-Z_]+)\s+(\d+)\s*$/.exec(line);
    if (!m) continue;
    const local = splitHostPort(m[1]), remote = splitHostPort(m[2]);
    if (local && remote) rows.push({ local, remote, state: m[3], pid: Number(m[4]) });
  }
  return rows;
}

export function isLocalAddress(ip) {
  const s = String(ip).toLowerCase();
  if (s === '::1' || s === '::' || s === '0.0.0.0' || s.startsWith('127.') || s.startsWith('10.') || s.startsWith('192.168.') || s.startsWith('169.254.')) return true;
  const m = /^172\.(\d+)\./.exec(s);
  if (m && Number(m[1]) >= 16 && Number(m[1]) <= 31) return true;
  return s.startsWith('fe80:') || s.startsWith('fc') || s.startsWith('fd');
}

/** The process and every process it started, from [{ProcessId, ParentProcessId}]. */
export function descendants(rootPid, tree) {
  const found = new Set([rootPid]);
  const rows = Array.isArray(tree) ? tree : [];
  let grew = true;
  while (grew) {
    grew = false;
    for (const r of rows) {
      if (r && found.has(r.ParentProcessId) && !found.has(r.ProcessId)) { found.add(r.ProcessId); grew = true; }
    }
  }
  return found;
}

/** Groups the live connections of `pids` by destination. `labels` maps an address to a public name we know. */
export function summarize(rows, pids, labels) {
  const groups = new Map();
  let localCount = 0;
  for (const r of rows) {
    if (!pids.has(r.pid) || !SHOWN_STATES.has(r.state)) continue;
    if (isLocalAddress(r.remote.ip)) { localCount++; continue; }
    const key = `${r.remote.ip}:${r.remote.port}`;
    const g = groups.get(key) || { label: labels.get(r.remote.ip) || null, ip: r.remote.ip, port: r.remote.port, count: 0, state: r.state, isAnthropic: false };
    g.count++;
    groups.set(key, g);
  }
  const conns = [...groups.values()].map(g => ({ ...g, isAnthropic: /(^|\.)anthropic\.com$/.test(g.label || '') }));
  conns.sort((a, b) => (b.isAnthropic - a.isAnthropic) || (!!b.label - !!a.label) || (b.count - a.count) || a.ip.localeCompare(b.ip));
  return { conns, localCount };
}

/** Looks the known NAMES up and returns Map(address -> name). A name that does not resolve is skipped. */
export async function resolveKnown(hosts = KNOWN_HOSTS, resolver = dns) {
  const pairs = [];
  await Promise.all(hosts.map(async host => {
    for (const fn of ['resolve4', 'resolve6']) {
      try { for (const ip of await resolver[fn](host)) pairs.push([host, ip]); } catch { /* not resolvable: no label */ }
    }
  }));
  // Several names can share one address (api and console do). Name it api.anthropic.com if that is one of them,
  // otherwise the first name alphabetically, so the label never depends on which lookup finished first.
  const labels = new Map();
  for (const [host, ip] of pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
    if (!labels.has(ip) || host === 'api.anthropic.com') labels.set(ip, host);
  }
  return labels;
}

function defaultRun(kind) {
  const [cmd, args] = kind === 'netstat'
    ? [systemExe('netstat'), ['-ano']]
    : [systemExe('powershell'), ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId | ConvertTo-Json -Compress']];
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, timeout: 8000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
  });
}

/**
 * Watches the connections of the process `getPid()` returns. Calls onChange({conns, localCount}) only when
 * the picture changes. Every failure is swallowed: this is a nice-to-have and must never hurt the dock.
 */
export function createConnectionWatcher({ getPid, onChange, run = defaultRun, resolve = resolveKnown, platform = process.platform, intervalMs = 2000 } = {}) {
  let timer = null, last = '', labels = new Map(), labelsAt = -Infinity, tree = null, treeAt = -Infinity;
  const emit = s => { const j = JSON.stringify(s); if (j !== last) { last = j; try { onChange?.(s); } catch { /* ignore */ } } };

  async function poll() {
    if (platform !== 'win32') return;
    try {
      const pid = getPid();
      if (!pid) return emit({ conns: [], localCount: 0 });
      const now = Date.now();
      if (now - labelsAt > 5 * 60_000) { labels = await resolve(); labelsAt = now; }
      if (now - treeAt > 10_000) { try { tree = JSON.parse(await run('tree')); } catch { tree = null; } treeAt = now; }
      const rows = parseNetstat(await run('netstat'));
      emit(summarize(rows, descendants(pid, Array.isArray(tree) ? tree : tree ? [tree] : []), labels));
    } catch { /* keep the last picture */ }
  }

  return {
    poll,
    start() { if (!timer) { timer = setInterval(poll, intervalMs); timer.unref?.(); poll(); } },
    stop() { clearInterval(timer); timer = null; },
  };
}

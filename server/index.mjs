// Pulse server: serves the page, runs one real terminal, and receives Claude Code hook events.
// Local only. Every entry point checks Host, and each one needs a secret the page or the hook script holds.
import http from 'node:http';
import { envVar, apiKeyPolicy, homeDir } from './env.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import { narrate } from './narrate.mjs';
import { detectStack } from './stack.mjs';
import { StuckDetector } from './stuck.mjs';
import { PhaseTracker, isAnswer } from './phase.mjs';
import { createScreenReader } from './screen.mjs';
import { TokenMeter, STEP_MS } from './meter.mjs';
import { PRODUCT_NAME } from './brand.mjs';
import { PaceTracker } from './pace.mjs';
import { createTranscriptReader } from './usage.mjs';
import { thinkingArgs, probeThinkingFlag } from './thoughts.mjs';
import { summaryArgs } from './summary.mjs';
import { loadSettings, saveSettings } from './settings.mjs';
import { LoopWatch, QuietList, sendWarnings, unknownKeys } from './warn-rules.mjs';
import { PaceWatch, slowDownTips } from './pace-level.mjs';
import { createTrialLog } from './trial-log.mjs';
import { systemExe } from './system.mjs';
import { parseStatus, existingStatusLine, writeStatusSettings } from './statusline.mjs';
import { openWindow, shouldOpen } from './open-window.mjs';
import { createConnectionWatcher } from './connections.mjs';
import { createMcpState, createConfigReader, parseMcpLine, runProbe } from './mcp.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const MAX_BODY = 256 * 1024;
const MAX_MESSAGE = 1024 * 1024; // one websocket message: a big paste fits, a memory flood does not
const RING = 300;
const TAIL_MAX = 400_000; // how much terminal output is kept for a page that reconnects

const STATIC = {
  '/': ['web/index.html', 'text/html; charset=utf-8'],
  '/style.css': ['web/style.css', 'text/css; charset=utf-8'],
  '/app.js': ['web/app.js', 'text/javascript; charset=utf-8'],
  '/spark-model.js': ['web/spark-model.js', 'text/javascript; charset=utf-8'],
  '/spark.js': ['web/spark.js', 'text/javascript; charset=utf-8'],
  '/icons.js': ['web/icons.js', 'text/javascript; charset=utf-8'],
  '/polish.css': ['web/polish.css', 'text/css; charset=utf-8'],
  '/cat-model.js': ['web/cat-model.js', 'text/javascript; charset=utf-8'],
  '/cat.js': ['web/cat.js', 'text/javascript; charset=utf-8'],
  '/bubbles.css': ['web/bubbles.css', 'text/css; charset=utf-8'],
  '/map-model.js': ['web/map-model.js', 'text/javascript; charset=utf-8'],
  '/map.js': ['web/map.js', 'text/javascript; charset=utf-8'],
  '/reactor-model.js': ['web/reactor-model.js', 'text/javascript; charset=utf-8'],
  '/reactor.js': ['web/reactor.js', 'text/javascript; charset=utf-8'],
  '/live-model.js': ['web/live-model.js', 'text/javascript; charset=utf-8'],
  '/live.js': ['web/live.js', 'text/javascript; charset=utf-8'],
  '/net.js': ['web/net.js', 'text/javascript; charset=utf-8'],
  '/mcp-model.js': ['web/mcp-model.js', 'text/javascript; charset=utf-8'],
  '/mcp.js': ['web/mcp.js', 'text/javascript; charset=utf-8'],
  '/mcp.css': ['web/mcp.css', 'text/css; charset=utf-8'],
  '/coach-model.js': ['web/coach-model.js', 'text/javascript; charset=utf-8'],
  '/coach.js': ['web/coach.js', 'text/javascript; charset=utf-8'],
  '/where-model.js': ['web/where-model.js', 'text/javascript; charset=utf-8'],
  '/where.js': ['web/where.js', 'text/javascript; charset=utf-8'],
  '/warn.css': ['web/warn.css', 'text/css; charset=utf-8'],
  '/warn-model.js': ['web/warn-model.js', 'text/javascript; charset=utf-8'],
  '/warn.js': ['web/warn.js', 'text/javascript; charset=utf-8'],
  '/star-model.js': ['web/star-model.js', 'text/javascript; charset=utf-8'],
  '/star.js': ['web/star.js', 'text/javascript; charset=utf-8'],
  '/summary-model.js': ['web/summary-model.js', 'text/javascript; charset=utf-8'],
  '/summary.js': ['web/summary.js', 'text/javascript; charset=utf-8'],
  '/glass.css': ['web/glass.css', 'text/css; charset=utf-8'],
  '/mind.css': ['web/mind.css', 'text/css; charset=utf-8'],
  '/mind-model.js': ['web/mind-model.js', 'text/javascript; charset=utf-8'],
  '/mind.js': ['web/mind.js', 'text/javascript; charset=utf-8'],
  '/meter.css': ['web/meter.css', 'text/css; charset=utf-8'],
  '/meter-model.js': ['web/meter-model.js', 'text/javascript; charset=utf-8'],
  '/meter.js': ['web/meter.js', 'text/javascript; charset=utf-8'],
  '/stream': ['web/stream.html', 'text/html; charset=utf-8'],
  '/stream.js': ['web/stream.js', 'text/javascript; charset=utf-8'],
  '/stream-model.js': ['web/stream-model.js', 'text/javascript; charset=utf-8'],
  '/brand.js': ['web/brand.js', 'text/javascript; charset=utf-8'],
  '/vendor/xterm.js': ['node_modules/@xterm/xterm/lib/xterm.js', 'text/javascript; charset=utf-8'],
  '/vendor/xterm.css': ['node_modules/@xterm/xterm/css/xterm.css', 'text/css; charset=utf-8'],
  '/vendor/addon-fit.js': ['node_modules/@xterm/addon-fit/lib/addon-fit.js', 'text/javascript; charset=utf-8'],
};

// ConPTY does not search PATH: it needs the full path to a real .exe.
export function resolveExe(name) {
  if (/[\\/]/.test(name)) return name;
  try {
    const win = process.platform === 'win32';
    // "$PATH:name" searches PATH only. Plain where.exe would look in the project folder first.
    const out = execFileSync(win ? systemExe('where') : 'which', [win ? `$PATH:${name}` : name], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    return (process.platform === 'win32' ? out.find(l => /\.exe$/i.test(l)) : out[0]) || null;
  } catch { return null; }
}

// Recordings are meant to be shared, so they never contain what Claude read (tool_response) or the transcript path,
// and long strings in tool_input (file contents, big edits) are clipped.
const RECORD_DROP = new Set(['tool_response', 'transcript_path']);
const RECORD_CLIP = 2000;
export function sanitizeForRecord(body) {
  const out = {};
  for (const [k, v] of Object.entries(body)) {
    if (RECORD_DROP.has(k)) continue;
    out[k] = (k === 'tool_input' && v && typeof v === 'object')
      ? Object.fromEntries(Object.entries(v).map(([a, b]) => [a, typeof b === 'string' && b.length > RECORD_CLIP ? b.slice(0, RECORD_CLIP) + '…' : b]))
      : v;
  }
  return out;
}

// Why the plan figures can be missing. Fixed sentences, because the stream view is sent them too.
const LIMITS_WAITING = 'Sent by Claude Code to Claude subscribers, after the first reply.';
const LIMITS_OWN_LINE = `Not captured: you have your own status line, and ${PRODUCT_NAME} does not replace it.`;
const LIMITS_REPLAY = 'Plan usage is never saved in recordings.';
const isClaude = command => /^claude(\.exe|\.cmd)?$/i.test(path.basename(command));

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a ?? '')), y = Buffer.from(String(b ?? ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// The stream view's key is kept between runs, so the address saved in OBS keeps working. It can only read the gauge.
function keptViewKey(stateDir) {
  const file = path.join(stateDir, 'view-key');
  try { const k = fs.readFileSync(file, 'utf8').trim(); if (/^[0-9a-f]{48}$/.test(k)) return k; } catch { /* first run */ }
  const k = crypto.randomBytes(24).toString('hex');
  try { fs.mkdirSync(stateDir, { recursive: true }); fs.writeFileSync(file, k, { mode: 0o600 }); } catch { /* then it lasts for this run */ }
  return k;
}

export function createDock(opts = {}) {
  const host = '127.0.0.1';
  const stateDir = opts.stateDir || homeDir();
  const cwd = opts.cwd || envVar('CWD') || process.env.INIT_CWD || process.cwd();
  const command = resolveExe(opts.command || envVar('CMD') || 'claude');
  const pageToken = crypto.randomBytes(24).toString('hex');
  const hookToken = crypto.randomBytes(24).toString('hex');
  const dockSession = crypto.randomBytes(12).toString('hex'); // tags events that come from the terminal this dock started
  const viewToken = keptViewKey(stateDir); // the stream view's: it can only ever receive meter readings
  const ring = [];
  const thoughts = []; // recent thinking-panel lines from this dock's own transcript
  let startedAt = 0;
  let thinkingFlag; // asked once: does this Claude Code know --thinking-display?
  const viewers = new Set();
  // Which sessions each page sees: 'dock' (this dashboard's own terminals) or 'all' (every Claude Code window on the PC).
  // Enforced here, not in the page: a page asking for its own sessions is never sent anyone else's events.
  const scopes = new Map(); // ws -> 'dock' | 'all'
  const sees = (ws, dock) => !!dock || scopes.get(ws) === 'all';
  const meterViewers = new Set();
  // Every tab has its own meter, so one session's readings never mix with another's. Plan limits are plan-wide,
  // so they are shared: one pace record, and the latest limits copied to every meter.
  const meters = new Map(); // tab id -> TokenMeter
  let sharedPace = new PaceTracker();
  const meterFor = tab => {
    const id = tab || 1;
    let m = meters.get(id);
    if (!m) {
      m = new TokenMeter(); m.pace = sharedPace;
      const any = [...meters.values()].find(x => x.limits);
      if (any) { m.limits = any.limits; m.limitsAt = any.limitsAt; }
      meters.set(id, m);
    }
    return m;
  };
  let meter = meterFor(1); // the tab you are looking at: what the instrument and the stream view show
  let replayClock = null; // set while replaying: the meter then runs on the recording's own time, at any speed
  let usageReader = null, tickTimer = null, sentUpTo = 0;
  let limitsNote = LIMITS_WAITING;
  let nextId = 1;
  let stack = detectStack(cwd);
  let stackTimer = null;
  let netState = { conns: [], localCount: 0 };
  let netWatch = null;
  // MCP servers per tab, from each session's own transcript reports; config and the manual probe are kept apart.
  const mcp = createMcpState();
  const mcpConfig = createConfigReader({ cwd, ...(opts.mcpHome ? { home: opts.mcpHome, claudeDir: path.join(opts.mcpHome, '.claude') } : {}) });
  let mcpProbe = null, mcpProbing = false, mcpTimer = null;
  let replayStarted = false;
  const stuck = new StuckDetector();
  const trial = createTrialLog({ file: path.join(stateDir, 'trial.jsonl') });
  let loops = new LoopWatch(), quiet = new QuietList(), paceWatch = new PaceWatch();
  const shown = new Map(); // key -> the warning, so a page can dismiss it by name
  const tracker = new PhaseTracker();
  // One dashboard can run several Claude terminals (tabs). Tab 1 uses dockSession; each later tab gets its own tag.
  const tabs = new Map(); // id -> { id, term, tail, session, screen }
  const MAX_TABS = 6;
  let nextTab = 1, activeTab = 0;
  const sessionTab = new Map(); // a Claude Code session id -> the tab it runs in
  let termOwner = null; // the page that is typing into the terminals right now; null while no page is attached
  let lastSeen = Date.now(); // the last moment a page was attached or Claude did anything; the idle stop counts from here
  let idleTimer = null;
  let port = opts.port ?? 47821;
  // A short plain-text diary of why things stopped. Never holds prompt text or screen output.
  const note = (kind, detail = '') => {
    if (opts.stopLog === false) return;
    try { fs.mkdirSync(stateDir, { recursive: true }); fs.appendFileSync(path.join(stateDir, 'stop-reasons.log'), `${new Date().toISOString()} ${kind}${detail === '' ? '' : ' ' + detail}
`); } catch { /* the diary is optional */ }
  };
  let pty = null;
  let oversized = 0; // hook bodies refused as too big

  const secure = () => ({
    'x-frame-options': 'DENY', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store',
    'content-security-policy': `default-src 'self'; connect-src 'self' ws://127.0.0.1:${port} ws://localhost:${port}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
  });
  const hostOk = h => { const m = /^(127\.0\.0\.1|localhost):(\d+)$/.exec(h || ''); return !!m && Number(m[2]) === port; };
  const originOk = o => { const m = /^http:\/\/(127\.0\.0\.1|localhost):(\d+)$/.exec(o || ''); return !!m && Number(m[2]) === port; };

  function refreshStackSoon() {
    clearTimeout(stackTimer);
    stackTimer = setTimeout(() => {
      let next; try { next = detectStack(cwd); } catch { return; } // a timer that throws would take the whole dock down
      if (JSON.stringify(next) === JSON.stringify(stack)) return;
      stack = next;
      const msg = JSON.stringify({ t: 'stack', stack });
      for (const ws of viewers) if (ws.readyState === 1) ws.send(msg);
    }, 1000);
    stackTimer.unref?.();
  }

  // ---- the token activity instrument ----
  const meterNow = () => (replayClock ? Math.min(replayClock.base + (Date.now() - replayClock.wall) * replayClock.speed, replayClock.cap) : Date.now());
  const meterMessage = extra => JSON.stringify({ t: 'meter', m: { ...meter.snapshot(meterNow()), replay: replayClock?.label ?? null, limitsNote }, ...extra });
  const sendMeter = ws => ws.send(meterMessage({ history: meter.history() }));
  function record(entry) {
    if (!opts.record) return;
    try { fs.appendFileSync(opts.record, JSON.stringify({ ts: Date.now(), ...entry }) + '\n'); } catch { /* recording is optional: a failed write must not stop the dashboard */ }
  }
  function onRequest(rec, tab) {
    const { at, ...usage } = rec;
    record({ usage });
    // A resumed session's old requests count toward the totals but are not marked on the scope.
    meterFor(tab).request(usage, meterNow(), { marker: at !== null && Date.now() - at < 60_000, at });
  }
  // A resumed session's transcript holds old turns too; only what is written from now on belongs on the panel.
  function onThought(item) {
    if (item.at === null || item.at < startedAt - 5000 || thoughts.some(x => x.key === item.key)) return;
    thoughts.push(item); if (thoughts.length > 40) thoughts.shift();
    const msg = JSON.stringify({ t: 'thought', item });
    for (const ws of viewers) if (ws.readyState === 1) ws.send(msg);
  }
  function tick() {
    if (!replayClock) usageReader?.poll(); // every tick: this is how soon a thought reaches the page
    const now = meterNow();
    for (const m of meters.values()) m.advance(now);
    const points = meter.history().filter(p => p[0] > sentUpTo);
    if (points.length) sentUpTo = points.at(-1)[0];
    if (!points.length || (!viewers.size && !meterViewers.size)) return;
    const msg = meterMessage({ points });
    for (const set of [viewers, meterViewers]) for (const ws of set) if (ws.readyState === 1) ws.send(msg);
  }
  // One reading of the on-screen counter, live or replayed: the meter first, so the banner shows the same rate.
  // Each tab's counter feeds that tab's meter; only the tab you are looking at drives the banner.
  function onSpin(stats, tab = 0) {
    const t = meterNow(), m = meterFor(tab);
    m.sample(stats.tokens, t);
    if (tab && tab !== (activeTab || 1)) return;
    const msg = JSON.stringify({ t: 'spin', stats: { ...stats, rate: m.snapshot(t).live.rate } });
    for (const v of viewers) if (v.readyState === 1) v.send(msg);
  }

  // The page's instrument and the stream view follow the tab you are looking at. On a switch they get that tab's whole
  // scope history, which replaces what they held, so two sessions' traces are never drawn as one.
  function refocus() {
    const next = meterFor(activeTab || 1);
    if (next === meter) return;
    meter = next;
    meter.advance(meterNow());
    const history = meter.history();
    sentUpTo = history.length ? history.at(-1)[0] : sentUpTo;
    const msg = meterMessage({ history });
    for (const set of [viewers, meterViewers]) for (const ws of set) if (ws.readyState === 1) ws.send(msg);
  }
  // A closed tab's session tags are dropped, so the map cannot grow for as long as the dashboard runs.
  function sessionTabForget(id) { for (const [k, v] of sessionTab) if (v === id) sessionTab.delete(k); }

  const tabList = () => ({ t: 'tabs', tabs: [...tabs.values()].map(x => ({ id: x.id })), active: activeTab });
  const tabOfSession = h => {
    if (safeEqual(h, dockSession)) return 1;
    for (const x of tabs.values()) if (safeEqual(h, x.session)) return x.id;
    return 0;
  };

  function broadcastPhase(p) {
    if (!p) return;
    if (p.dock && sessionTab.has(p.session)) p.tab = sessionTab.get(p.session);
    if (p.dock) meterFor(p.tab).setPhase(p.phase, meterNow(), { newTurn: p.phase === 'thinking' && p.detail === 'prompt' });
    const msg = JSON.stringify({ t: 'phase', phase: p });
    for (const ws of viewers) if (ws.readyState === 1 && sees(ws, p.dock)) ws.send(msg);
  }

  // ---- warnings: off, a silent trial (the default), or on. A recording shows them and writes nothing. ----
  const keyNotice = opts.replay ? null : apiKeyPolicy({ ...(opts.env || process.env) }); // a copy: nothing is removed here
  const warnMode = () => (replayClock ? 'on' : loadSettings(stateDir).warnings);
  const toViewers = message => { const msg = JSON.stringify(message); for (const ws of viewers) if (ws.readyState === 1) ws.send(msg); };
  function warn(found, session) {
    const mode = warnMode();
    if (mode === 'off') return;
    const list = found.filter(w => quiet.allows(w));
    if (!list.length) return;
    if (!replayClock) {
      for (const w of list) trial.add({ kind: 'would-warn', rule: w.rule, session, numbers: w.rule === 'memory' || w.rule === 'limit' ? { pct: w.level } : { count: w.level } });
    }
    for (const w of list) shown.set(w.key, w);
    // In the silent trial nobody can wave a warning through, so it is treated as waved through: one line per problem.
    if (mode === 'trial') for (const w of list) quiet.dismiss(w);
    else toViewers({ t: 'warning', w: list[0], others: list.slice(1) });
  }

  function checkPrompt(body, ev) {
    const now = meterNow(), reading = meterFor(ev.tab).snapshot(now);
    const found = sendWarnings({ prompt: body.prompt, reading, repeat: stuck.wouldRepeat(ev.session, ev.text), now });
    quiet.settle([...found.map(w => w.key), ...unknownKeys(reading, now)]);
    warn(found, ev.session);
  }

  function checkPace() {
    const mode = warnMode();
    if (mode === 'off') return;
    const now = meterNow(), reading = meter.snapshot(now), five = reading.limits?.fiveHour;
    if (!five) return;
    paceWatch.reading(reading.pace, five.resetsAt, now);
    const pace = paceWatch.read(five.pct, now);
    if (!replayClock && pace.announce) trial.add({ kind: 'pace', rule: pace.level, session: dockSession, numbers: { pct: five.pct, perHour: reading.pace.perHour, minutes: (reading.pace.runsOutAt - now) / 60_000 } });
    if (mode !== 'on') return;
    const tips = pace.level === 'calm' ? [] : slowDownTips({
      memoryPct: reading.context?.pct ?? null, model: reading.model,
      helperRecent: reading.turns.slice(0, 3).some(t => t.helper > 0), summaryOn: loadSettings(stateDir).summary,
    });
    const numbers = pace.level === 'calm' ? {} : { pct: five.pct, perHour: reading.pace.perHour, outInMs: reading.pace.runsOutAt - now };
    toViewers({ t: 'pace', pace: { ...pace, ...numbers }, tips });
  }

  function publish(ev) {
    lastSeen = Date.now();
    ev.id = nextId++; ev.ts = Date.now();
    ring.push(ev); if (ring.length > RING) ring.shift();
    if (ev.kind === 'edit' || ev.kind === 'write') refreshStackSoon();
    const msg = JSON.stringify({ t: 'event', ev });
    for (const ws of viewers) if (ws.readyState === 1 && sees(ws, ev.dock)) ws.send(msg);
    const alert = stuck.feed(ev);
    if (alert) publish({ ...alert, dock: ev.dock, ...(ev.tab ? { tab: ev.tab } : {}) });
    if (ev.dock) {
      const loop = loops.feed(ev);
      if (loop) warn([loop], ev.session);
    }
    broadcastPhase(tracker.feed(ev));
  }

  // The whole MCP picture for the page. Config files are re-read only when they changed (mtime), never on a timer.
  function mcpMessage() {
    let config = null; try { config = mcpConfig(); } catch { config = null; }
    const ids = new Set([...tabs.keys(), ...mcp.tabs()]);
    return { t: 'mcp', sessions: [...ids].sort((a, b) => a - b).map(id => mcp.view(id, { config, probe: mcpProbe })),
      probe: { running: mcpProbing, at: mcpProbe?.at ?? null, ok: mcpProbe?.ok ?? null, problem: mcpProbe?.problem ?? null, allowed: !opts.replay } };
  }
  // Reports come in bursts (one transcript pass can hold several): pages get one message per burst.
  function sendMcp() {
    if (mcpTimer) return;
    mcpTimer = setTimeout(() => { mcpTimer = null; if (!viewers.size) return; const msg = JSON.stringify(mcpMessage()); for (const v of viewers) if (v.readyState === 1) v.send(msg); }, 100);
    mcpTimer.unref?.();
  }
  const onTranscriptLine = (text, tab) => { if (!tab) return; const rec = parseMcpLine(text); if (rec && mcp.apply(tab, rec)) sendMcp(); };

  const settingsMessage = () => ({ settings: loadSettings(stateDir), summaryLocked: !!envVar('NO_SUMMARY') });

  // Every hook payload, live or replayed, goes through here so the narrator, the loop detector and the page all agree.
  function ingest(body, { dock = false, tab = 0 } = {}) {
    const ev = narrate(body);
    if (ev && dock && tab) { ev.tab = tab; if (ev.session) { sessionTab.set(ev.session, tab); if (sessionTab.size > 200) sessionTab.delete(sessionTab.keys().next().value); } }
    if (ev && dock && ev.kind === 'prompt') { checkPrompt(body, ev); meterFor(tab).turnStart(meterNow()); } // before the loop detector counts this prompt
    // Which session starts really happen, "compact" among them, is noted so the memory rule can be checked.
    if (dock && !replayClock && body?.hook_event_name === 'SessionStart' && warnMode() !== 'off') trial.add({ kind: 'session', rule: body.source, session: ev?.session });
    if (ev?.memoryReset && dock) meterFor(tab).memoryReset(meterNow());
    // An MCP tool starting is shown as activity on its server. It is not a health check and changes no status.
    if (dock && tab && body?.hook_event_name === 'PreToolUse' && typeof body.tool_name === 'string' && body.tool_name.startsWith('mcp__')) {
      const hit = mcp.activity(tab, body.tool_name, Date.now());
      if (hit) { toViewers({ t: 'mcp-activity', tab, key: hit.key, at: Date.now() }); if (hit.created) sendMcp(); } // a full update only for a server not listed yet
    }
    if (ev) { ev.dock = dock; publish(ev); }
    if (ev?.cleared && dock) { const m = meterFor(tab); m.setLimits({ limits: m.limits, context: null }, meterNow(), { fresh: false }); }
    return ev;
  }

  async function handle(req, res) {
    if (!hostOk(req.headers.host)) { res.writeHead(421).end(); return; }
    const url = (req.url || '/').split('?')[0];

    if (req.method === 'POST' && (url === '/event' || url === '/statusline')) {
      // Browsers always send Origin on cross-site POSTs; the hook script never does. Reject any that has one.
      if (req.headers.origin || !safeEqual(req.headers['x-claude-glass-token'], hookToken)) { res.writeHead(403).end(); return; }
      let size = 0; const chunks = [];
      // Current hooks never send this much (they drop tool results). An older hook might: say so in the diary rather than lose it silently.
      for await (const c of req) { size += c.length; if (size > MAX_BODY) { oversized += 1; note('oversized-event', `bytes>${MAX_BODY} count=${oversized}`); res.writeHead(413).end(); req.destroy(); return; } chunks.push(c); }
      let body; try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { res.writeHead(400).end(); return; }
      const fromTab = tabOfSession(req.headers['x-claude-glass-session']);
      const isDock = fromTab > 0;
      if (url === '/statusline') {
        // Only this dock's own terminal. parseStatus keeps the figures; the rest is dropped right here.
        if (isDock) {
          const status = parseStatus(body);
          if (status.transcriptPath) usageReader?.add(status.transcriptPath, fromTab);
          const own = meterFor(fromTab), t = meterNow();
          if (status.model) own.model = status.model;
          // Context belongs to this tab alone. Plan limits are the same for every tab, so every meter gets them.
          if (status.limits || status.context) own.setLimits({ limits: status.limits ?? own.limits, context: status.context }, t, { fresh: !!status.limits });
          if (status.limits) for (const m of meters.values()) if (m !== own) { m.limits = own.limits; m.limitsAt = own.limitsAt; }
          if (status.limits) checkPace();
        }
        res.writeHead(204).end(); return;
      }
      if (isDock && typeof body?.transcript_path === 'string' && usageReader?.add(body.transcript_path, fromTab)) usageReader.poll();
      // Hooks fire for every Claude Code window on the computer. Only this dock's own terminal is recorded.
      if (isDock) record({ body: sanitizeForRecord(body) });
      ingest(body, { dock: isDock, tab: fromTab });
      res.writeHead(204).end(); return;
    }

    if (req.method === 'GET' && STATIC[url]) {
      const [file, type] = STATIC[url];
      let data; try { data = fs.readFileSync(path.join(root, file)); } catch { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'content-type': type, ...secure() }).end(data);
      return;
    }
    res.writeHead(404, secure()).end();
  }
  // A request cut off half way, or a payload that trips something up, must not end the process.
  const server = http.createServer((req, res) => { handle(req, res).catch(() => { try { res.destroy(); } catch { /* gone */ } }); });

  // Starts one Claude terminal as a new tab, and tells every page about it.
  let opening = false; // a tab is being started (the probe may still be answering)
  async function openTab(ws, cols, rows) {
    if (opening) { ws.send(JSON.stringify({ t: 'term-busy' })); return; }
    opening = true;
    try {
      pty ||= (await import('@lydell/node-pty')).default;
      const id = nextTab++;
      const session = id === 1 ? dockSession : crypto.randomBytes(12).toString('hex');
      const env = { ...process.env, TERM: 'xterm-256color', CLAUDE_GLASS_SESSION: session, PULSE_SESSION: session };
      apiKeyPolicy(env); // the key is kept unless the owner asks; the page shows a note that it is there
      // If Pulse was started from inside another Claude, do not pass on its "I am a child session" marker:
      // the terminal here is a normal top-level session, and the marker would switch its transcript saving off.
      delete env.CLAUDE_CODE_CHILD_SESSION;
      env.CLAUDE_GLASS_HOME = env.PULSE_HOME = stateDir; // so the hook and status line scripts report to THIS server
      let args = opts.args || [];
      if (opts.statusline ?? isClaude(command)) {
        if (args.includes('--settings') || existingStatusLine({ cwd })) limitsNote = LIMITS_OWN_LINE;
        else {
          limitsNote = LIMITS_WAITING;
          args = [...args, '--settings', writeStatusSettings(stateDir, path.join(root, 'hooks', 'pulse-statusline.mjs'))];
        }
      }
      // Asked once per Claude Code build and without blocking: hooks and pages are served while Claude Code answers.
      if (isClaude(command) && thinkingFlag === undefined && !envVar('NO_THINKING')) thinkingFlag = await probeThinkingFlag(command, { stateDir });
      args = thinkingArgs(args, { isClaude: isClaude(command), supported: () => !!thinkingFlag });
      args = summaryArgs(args, { isClaude: isClaude(command), enabled: loadSettings(stateDir).summary });
      const t = pty.spawn(command, args, { name: 'xterm-256color', cols, rows, cwd, env });
      const x = { id, term: t, tail: [], tailLen: 0, session, screen: null };
      tabs.set(id, x); activeTab = id; termOwner = ws;
      note('terminal-started', `pid=${t.pid}${id > 1 ? ` tab=${id}` : ''}`);
      x.screen = createScreenReader(stats => {
        if (tabs.get(id) !== x) return;
        if (activeTab === id) record({ spin: { verb: stats.verb, seconds: stats.seconds, tokens: stats.tokens } }); // a recording follows the tab you are looking at
        onSpin(stats, id);
      }, { cols, rows });
      meterFor(id).setSource('terminal', meterNow());
      mcp.start(id, Date.now()); sendMcp();
      const show = d => {
        // Kept as ~4 KB pieces trimmed from the front. Rebuilding one 400 KB string per output chunk made V8 hold
        // a large heap reserve under load.
        if (x.tail.length && x.tail.at(-1).length < 4096) x.tail[x.tail.length - 1] += d; else x.tail.push(d);
        x.tailLen += d.length;
        while (x.tail.length > 1 && x.tailLen - x.tail[0].length >= TAIL_MAX) x.tailLen -= x.tail.shift().length;
        if (tabs.get(id) === x && termOwner && termOwner.readyState === 1) termOwner.send(JSON.stringify({ t: 'out', tab: id, d }));
        x.screen?.write(d);
      };
      t.onData(d => { lastSeen = Date.now(); show(d); });
      // The real connections of the tab you are looking at (Windows only), pushed when they change.
      if (!netWatch) {
        netWatch = createConnectionWatcher({
          getPid: () => tabs.get(activeTab)?.term?.pid ?? null, platform: opts.netPlatform, intervalMs: opts.netIntervalMs, run: opts.netRun, resolve: opts.netResolve,
          onChange: s => { netState = s; const msg = JSON.stringify({ t: 'net', ...s }); for (const v of viewers) if (v.readyState === 1) v.send(msg); },
        });
        netWatch.start();
      }
      t.onExit(e => {
        note('terminal-exited', `code=${e.exitCode} signal=${e.signal ?? 0}${id > 1 ? ` tab=${id}` : ''}`);
        try { t.kill(); } catch { /* already gone: this only frees the pseudo-terminal's handles, which would otherwise keep the process alive */ }
        if (tabs.get(id) === x) {
          tabs.delete(id); x.screen?.dispose();
          if (activeTab === id) activeTab = tabs.size ? [...tabs.keys()][0] : 0;
          meters.get(id)?.setSource(null, meterNow());
          mcp.end(id, Date.now());
          if (tabs.size) { meters.delete(id); sessionTabForget(id); usageReader?.forget?.(id); mcp.forget(id); }
          sendMcp();
          if (!tabs.size) { termOwner = null; netWatch?.stop(); netWatch = null; }
          refocus();
        }
        toViewers({ t: 'exit', tab: id, code: e.exitCode, left: tabs.size });
        if (tabs.size) toViewers(tabList());
      });
      toViewers(tabList());
      refocus();
    } catch (err) { ws.send(JSON.stringify({ t: 'term-error', message: 'Could not start the terminal: ' + err.message })); }
    finally { opening = false; }
  }

  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE });
  server.on('upgrade', (req, socket, head) => {
    if (!hostOk(req.headers.host) || !originOk(req.headers.origin)) { socket.write('HTTP/1.1 403 Forbidden\r\n\r\n'); socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws));
  });

  wss.on('connection', ws => {
    let authed = false;
    const timer = setTimeout(() => { if (!authed) ws.close(4401, 'auth timeout'); }, 5000);
    ws.on('error', () => {}); // an oversized or broken message just ends that connection
    ws.on('message', async raw => {
      let m; try { m = JSON.parse(raw.toString()); } catch { return ws.close(4400, 'bad json'); }
      if (!m || typeof m !== 'object') return ws.close(4400, 'bad message');
      if (!authed) {
        const meterOnly = m?.view === 'meter';
        if (m?.t !== 'hello' || !safeEqual(m.token, meterOnly ? viewToken : pageToken)) return ws.close(4401, 'bad token');
        authed = true; clearTimeout(timer);
        const startReplay = () => { if (opts.replay && !replayStarted) { replayStarted = true; setTimeout(() => replay(opts.replay.file, opts.replay.speed), 800); } };
        // The stream view gets meter readings and nothing else: no events, no terminal, and nothing it sends is acted on.
        if (meterOnly) { meterViewers.add(ws); sendMeter(ws); startReplay(); return; }
        viewers.add(ws);
        // A page that names no scope is an older page: it keeps the old behaviour, every session. Anything unknown is narrow.
        scopes.set(ws, m.scope === undefined || m.scope === 'all' ? 'all' : 'dock');
        ws.send(JSON.stringify({ t: 'ready', ...settingsMessage(), recorded: !!opts.replay, keyNotice, viewKey: viewToken, cwd, stack, phases: tracker.all().filter(p => sees(ws, p.dock)), net: netState, replay: ring.filter(ev => sees(ws, ev.dock)).slice(-100), thoughts }));
        sendMeter(ws);
        ws.send(JSON.stringify(mcpMessage()));
        startReplay();
        if (opts.noTerminal) return ws.send(JSON.stringify({ t: 'term-error', message: 'Replay mode: you are watching a recorded session, so no terminal is started.' }));
        if (m.terminal === false) return;
        if (tabs.size) {
          // The terminals outlived their page. A page that comes back takes them up again; a second live page is turned away.
          if (termOwner && termOwner !== ws && termOwner.readyState === 1) return ws.send(JSON.stringify({ t: 'term-busy' }));
          termOwner = ws;
          note('page-reattached');
          ws.send(JSON.stringify(tabList()));
          const cols = clampInt(m.cols, 20, 400, 100), rows = clampInt(m.rows, 5, 200, 30);
          for (const x of tabs.values()) {
            ws.send(JSON.stringify({ t: 'term-resume', tab: x.id, d: x.tail.join('').slice(-TAIL_MAX) }));
            // A nudge in size makes Claude redraw its screen, so a cut-off tail still ends up looking right.
            try { x.term.resize(Math.max(20, cols - 1), rows); x.term.resize(cols, rows); x.screen?.resize(cols, rows); } catch { /* the terminal may be ending */ }
          }
          return;
        }
        if (!command) return ws.send(JSON.stringify({ t: 'term-error', message: `Could not find "${opts.command || envVar('CMD') || 'claude'}" on your PATH.` }));
        await openTab(ws, clampInt(m.cols, 20, 400, 100), clampInt(m.rows, 5, 200, 30));
        return;
      }
      if (m.t === 'tab-new') {
        if (!viewers.has(ws) || termOwner !== ws || !tabs.size || tabs.size >= MAX_TABS) return;
        await openTab(ws, clampInt(m.cols, 20, 400, 100), clampInt(m.rows, 5, 200, 30));
        return;
      }
      if (m.t === 'tab-close') {
        const x = tabs.get(m.tab);
        if (!x || termOwner !== ws || tabs.size < 2) return; // the last tab stays: closing it would end the whole session
        if (activeTab === x.id) activeTab = [...tabs.keys()].find(k => k !== x.id);
        try { x.term.kill(); } catch { /* already gone */ }
        refocus();
        return;
      }
      if (m.t === 'focus') {
        if (termOwner === ws && tabs.has(m.tab)) { activeTab = m.tab; toViewers(tabList()); refocus(); }
        return;
      }
      if (m.t === 'scope') {
        if (!viewers.has(ws)) return;
        const was = scopes.get(ws), next = m.scope === 'all' ? 'all' : 'dock';
        scopes.set(ws, next);
        // Widened: what it was not sent before, so the list it now shows is complete.
        if (was === 'dock' && next === 'all') ws.send(JSON.stringify({ t: 'backlog', replay: ring.filter(ev => !ev.dock).slice(-100), phases: tracker.all().filter(p => !p.dock) }));
        return;
      }
      if (m.t === 'mcp-refresh') { if (viewers.has(ws)) ws.send(JSON.stringify(mcpMessage())); return; }
      if (m.t === 'mcp-probe') {
        // Only on the owner's click, one at a time, never while replaying. It asks no model; see server/mcp.mjs.
        if (!viewers.has(ws) || mcpProbing || opts.replay) return;
        mcpProbing = true; sendMcp();
        // A test passes its own runner in place of the real CLI, so it must not depend on claude being installed.
        const cli = isClaude(command || '') ? command : opts.mcpProbeRun ? 'claude' : resolveExe('claude');
        try { mcpProbe = cli ? await runProbe({ command: cli, cwd, ...(opts.mcpProbeRun ? { run: opts.mcpProbeRun } : {}) }) : { at: Date.now(), ok: false, servers: [], problem: 'missing-cli' }; }
        catch { mcpProbe = { at: Date.now(), ok: false, servers: [], problem: 'failed' }; }
        mcpProbing = false; note('mcp-probe', mcpProbe.ok ? `servers=${mcpProbe.servers.length}` : mcpProbe.problem); sendMcp();
        return;
      }
      if (m.t === 'settings') {
        if (!viewers.has(ws)) return; // the stream view can change nothing
        saveSettings(stateDir, m.set);
        const msg = JSON.stringify({ t: 'settings', ...settingsMessage() });
        for (const v of viewers) if (v.readyState === 1) v.send(msg);
        return;
      }
      if (m.t === 'feedback' || m.t === 'dismiss' || m.t === 'trial') {
        if (!viewers.has(ws)) return;
        if (m.t === 'dismiss') { const w = shown.get(m.key); if (w) quiet.dismiss(w); }
        else if (m.t === 'feedback') { if ((m.kind === 'unhelpful' || m.kind === 'missed') && !replayClock && warnMode() !== 'off') trial.add({ kind: m.kind, rule: m.rule, session: dockSession }); }
        else {
          if (m.op === 'clear') trial.clear();
          ws.send(JSON.stringify({ t: 'trial', entries: trial.list() }));
        }
        return;
      }
      const x = tabs.get(m.tab ?? activeTab);
      if (!x || termOwner !== ws) return; // an exited terminal throws when written to or resized; so does a page that is not the owner
      const mine = x.term;
      if (m.t === 'in' && typeof m.d === 'string') { mine.write(m.d); if (isAnswer(m.d)) tracker.clearWaiting().forEach(broadcastPhase); }
      else if (m.t === 'resize') {
        const cols = clampInt(m.cols, 20, 400, 100), rows = clampInt(m.rows, 5, 200, 30);
        mine.resize(cols, rows);
        x.screen?.resize(cols, rows);
      }
    });
    ws.on('close', (code, reason) => {
      clearTimeout(timer); viewers.delete(ws); meterViewers.delete(ws); scopes.delete(ws); lastSeen = Date.now();
      if (authed) note('page-closed', `code=${code}${reason?.length ? ' reason=' + reason.toString().slice(0, 40) : ''}${termOwner === ws ? ' (terminal kept running)' : ''}`);
      // Claude keeps running: a dropped page is not a reason to end a session. The page reconnects with the same key.
      if (termOwner === ws) termOwner = null;
    });
  });

  async function replay(file, speed = 4) {
    let lines;
    try { lines = fs.readFileSync(file, 'utf8').split(/\r?\n/); } catch { return; }
    const records = [];
    for (const line of lines) {
      let rec; try { rec = JSON.parse(line); } catch { continue; }
      if (rec && [rec.body, rec.spin, rec.usage].some(x => typeof x === 'object' && x !== null)) records.push(rec);
    }
    // A fresh meter on the recording's own timeline: the readings are the same at every playback speed.
    const start = Math.max(meterNow(), Date.now());
    const clock = replayClock = { base: start, wall: Date.now(), speed, cap: start, label: speed };
    meters.clear(); sharedPace = new PaceTracker(); meter = meterFor(1);
    loops = new LoopWatch(); quiet = new QuietList(); paceWatch = new PaceWatch();
    sentUpTo = 0;
    limitsNote = LIMITS_REPLAY;
    meter.setSource('replay', start, { noTokens: !records.some(r => r.spin) });
    let first = null, prev = null, at = start, tokens = null, tokensChangedAt = 0, firstTokenAt = 0;
    for (const rec of records) {
      if (Number.isFinite(rec.ts)) {
        first ??= rec.ts;
        at = Math.max(at, start + (rec.ts - first));
        clock.cap = at;
        if (prev !== null) await new Promise(r => setTimeout(r, Math.min(3000, Math.max(0, rec.ts - prev) / speed)));
        prev = rec.ts;
        clock.base = at; clock.wall = Date.now();
      }
      if (replayClock !== clock) return; // closed, or another replay took over
      if (rec.body) ingest(rec.body, { dock: true });
      else if (rec.usage) meter.request(rec.usage, meterNow());
      else {
        const now = Date.now(), next = Number.isFinite(rec.spin.tokens) ? rec.spin.tokens : null;
        if (next !== tokens && next !== null) { tokensChangedAt = now; if (tokens === null) firstTokenAt = now; }
        tokens = next;
        onSpin({ verb: String(rec.spin.verb || '').slice(0, 40), seconds: Number.isFinite(rec.spin.seconds) ? rec.spin.seconds : null, tokens, at: now, tokensChangedAt, firstTokenAt: next === null ? 0 : firstTokenAt });
      }
    }
    // Afterwards the clock runs on at normal speed, so the needle settles and the scope keeps scrolling.
    Object.assign(clock, { base: at, wall: Date.now(), speed: 1, cap: Infinity });
  }

  return {
    get port() { return port; },
    // The key sits after the #, which a browser never sends over the network.
    get url() { return `http://127.0.0.1:${port}/#k=${pageToken}`; },
    get dockSession() { return dockSession; },
    get terminalPid() { return tabs.get(activeTab || 1)?.term?.pid ?? null; },
    get tabCount() { return tabs.size; },
    /** Sizes of everything that grows with use. For the memory tests and the diary; holds no content. */
    bufferStats() {
      return { ring: ring.length, thoughts: thoughts.length, tabs: tabs.size, meters: meters.size, sessionTab: sessionTab.size, phases: tracker.sessions.size,
        requests: [...meters.values()].reduce((s, m) => s + m.requests.size, 0), tails: [...tabs.values()].reduce((s, x) => s + x.tailLen, 0), reader: usageReader?.stats?.() ?? null, mcp: mcp.stats() };
    },
    /** Tab id -> the session tag its hooks carry. For tests; never sent to a page. */
    get tabSessions() { return new Map([...tabs.values()].map(x => [x.id, x.session])); },
    replay, note,
    pageToken, hookToken, viewToken,
    meterSnapshot: () => meter.snapshot(meterNow()),
    publish,
    start() {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(opts.port ?? 47821, host, () => {
          port = server.address().port;
          startedAt = Date.now();
          usageReader = createTranscriptReader({ root: opts.projectsRoot, onRequest, onThought, onLine: onTranscriptLine });
          tickTimer = setInterval(tick, STEP_MS);
          tickTimer.unref?.();
          // With the window hidden nobody can close it, so a server nobody is watching and Claude is not using stops itself.
          if (opts.idleStopMs) {
            idleTimer = setInterval(() => {
              if (viewers.size || meterViewers.size || replayClock) { lastSeen = Date.now(); return; }
              if (Date.now() - lastSeen < opts.idleStopMs) return;
              note('idle-stop', `after ${Math.round((Date.now() - lastSeen) / 60000)} min with no page and no activity`);
              clearInterval(idleTimer);
              opts.onIdleStop?.();
            }, Math.min(60_000, Math.max(50, Math.floor(opts.idleStopMs / 4))));
            idleTimer.unref?.();
          }
          if (opts.writeRuntime !== false) {
            fs.mkdirSync(stateDir, { recursive: true });
            fs.writeFileSync(path.join(stateDir, 'runtime.json'), JSON.stringify({ port, token: hookToken, key: pageToken, pid: process.pid }), { mode: 0o600 });
          }
          resolve({ port });
        });
      });
    },
    async close() {
      netWatch?.stop();
      clearTimeout(stackTimer);
      clearInterval(tickTimer); clearInterval(idleTimer);
      replayClock = null;
      for (const ws of wss.clients) ws.terminate();
      for (const x of [...tabs.values()]) { x.screen?.dispose(); try { x.term.kill(); } catch { /* the terminal may already have ended */ } }
      tabs.clear();
      if (opts.writeRuntime !== false) {
        // Only our own file: a newer Pulse may have written its details there since.
        try {
          const file = path.join(stateDir, 'runtime.json');
          if (JSON.parse(fs.readFileSync(file, 'utf8')).token === hookToken) fs.rmSync(file);
        } catch { /* a missing or unreadable file leaves nothing of ours to remove */ }
      }
      await new Promise(r => server.close(r));
    },
  };
}

function clampInt(v, lo, hi, dflt) { const n = Number.parseInt(v, 10); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt; }

export function run(args = process.argv.slice(2)) {
  const arg = n => { const k = args.indexOf(n); return k >= 0 ? args[k + 1] : null; };
  const replayFile = arg('--replay');
  let dock;
  const idleMin = Number(envVar('IDLE_STOP_MIN') ?? 15);
  dock = createDock({
    idleStopMs: idleMin > 0 ? idleMin * 60_000 : 0, onIdleStop: () => dock.close().finally(() => process.exit(0)),
    port: Number(envVar('PORT') || 47821),
    record: arg('--record') || undefined,
    noTerminal: !!replayFile,
    // A replay needs no hooks, so it leaves a running Pulse's connection details alone.
    writeRuntime: !replayFile,
    replay: replayFile ? { file: replayFile, speed: Number(arg('--speed')) || 4 } : undefined,
  });
  dock.note('server-started', `pid=${process.pid}`);
  for (const sig of ['SIGHUP', 'SIGBREAK']) { try { process.on(sig, () => { dock.note('signal', sig); dock.close().finally(() => process.exit(0)); }); } catch { /* not a signal on this system */ } }
  process.on('uncaughtException', e => { dock.note('uncaught-error', String(e?.code || e?.name || 'Error')); console.error(e); process.exit(1); });
  process.on('unhandledRejection', e => { dock.note('unhandled-rejection', String(e?.code || e?.name || 'Error')); });
  process.on('exit', code => dock.note('server-exit', `code=${code}`));
  dock.start().then(({ port }) => {
    const where = envVar('CWD') || process.env.INIT_CWD || process.cwd();
    console.log(`\n  ${PRODUCT_NAME} is running → ${dock.url}`);
    console.log('  That link is the key to your terminal. Do not share it or show it on screen.');
    console.log(replayFile ? `  Replaying ${replayFile}: it starts when the window opens.` : `  Claude will start in: ${where}`);
    if (arg('--record')) console.log(`  Recording events to ${arg('--record')}`);
    console.log(`  Stream view (token gauge only, for OBS): http://127.0.0.1:${port}/stream#k=${dock.viewToken}`);
    console.log('  Press Ctrl+C to stop.\n');
    if (shouldOpen(args)) openWindow(dock.url);
  }).catch(e => {
    if (e.code === 'EADDRINUSE') {
      // Already running: just bring up its window instead of failing.
      const taken = Number(envVar('PORT') || 47821);
      let running = null;
      try { running = JSON.parse(fs.readFileSync(path.join(homeDir(), 'runtime.json'), 'utf8')); } catch { /* not ours */ }
      if (running?.port === taken && /^[0-9a-f]{48}$/.test(running.key || '')) {
        const url = `http://127.0.0.1:${taken}/#k=${running.key}`;
        console.log(`\n  ${PRODUCT_NAME} is already running → ${url}`);
        if (shouldOpen(args)) openWindow(url);
        process.exit(0);
      }
      console.log(`\n  Port ${taken} is in use by something else. Close it, or set PULSE_PORT to another number.`);
      process.exit(1);
    }
    console.error(e); process.exit(1);
  });
  const stop = sig => () => { dock.note('signal', sig); dock.close().finally(() => process.exit(0)); };
  process.on('SIGINT', stop('SIGINT')); process.on('SIGTERM', stop('SIGTERM'));
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) run();

// The MCP servers window: what each session reports, config discovery, the manual probe, and what reaches the page.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocket } from 'ws';
import { createDock } from '../server/index.mjs';
import { parseMcpLine, createMcpState, createConfigReader, parseProbe, runProbe, cleanError, cleanName, serverKey } from '../server/mcp.mjs';
import '../web/mcp-model.js';

const M = globalThis.McpModel;
const SECRET = 'sk-ant-api03-' + 'Zx9'.repeat(14);
const line = (attachment, ts = '2026-12-08T10:00:00.000Z') => JSON.stringify({ type: 'attachment', timestamp: ts, attachment });
const tools = (added = [], extra = {}) => line({ type: 'deferred_tools_delta', addedNames: added, removedNames: [], pendingMcpServers: [], needsAuthMcpServers: [], failedMcpServers: [], ...extra }, extra.ts);
const T0 = Date.parse('2026-12-08T09:00:00.000Z');

// ---------- parsing ----------

test('reads the session reports and nothing else', () => {
  const r = parseMcpLine(tools(['Read', 'mcp__github__create_issue', 'mcp__github__list_prs', 'mcp__claude_ai_Gmail__send'], { needsAuthMcpServers: ['notion'], pendingMcpServers: ['plugin:cloudflare:cloudflare'] }));
  assert.equal(r.kind, 'tools');
  assert.deepEqual([...r.added.keys()], ['github', 'claude_ai_Gmail']);
  assert.equal(r.added.get('github').length, 2);
  assert.deepEqual(r.needsAuth, ['notion']);
  assert.deepEqual(parseMcpLine(line({ type: 'mcp_instructions_delta', addedNames: ['claude.ai Notion'], removedNames: [] })).added, ['claude.ai Notion']);
  // A list that is missing is "not told", not "empty".
  assert.equal(parseMcpLine(line({ type: 'deferred_tools_delta', addedNames: ['mcp__a__b'] })).failed, null);
});

test('malformed and unrelated lines are ignored', () => {
  for (const bad of ['', 'not json McpServers', '{"attachment":5,"x":"McpServers"}', '{"type":"assistant","message":{"content":"mcp__x__y"}}',
    line({ type: 'other', pendingMcpServers: ['x'] }), '{"attachment":{"type":"deferred_tools_delta","addedNames":"mcp__a__b","failedMcpServers":[null,7,{"name":3}]}}', undefined]) {
    const r = parseMcpLine(bad);
    if (r) { assert.deepEqual([...r.added.keys()], []); assert.deepEqual(r.failed, []); }
  }
});

test('names and errors are cleaned: no addresses, paths, request ids, JSON bodies or keys', () => {
  const e = cleanError(`HTTP 410: Error POSTing to https://mcp.example.com/sse?token=${SECRET} at C:\\Users\\someone\\x\\y.js: {"type":"error","request_id":"req_011ChpwABCDEFGH"}`);
  assert.match(e, /^HTTP 410: Error POSTing to an address at a path/);
  for (const leak of ['example.com', 'token', 'someone', 'req_', '{', SECRET]) assert.ok(!e.includes(leak), leak);
  assert.ok(!cleanError(`bad key ${SECRET}`).includes(SECRET));
  assert.equal(cleanError(''), null);
  assert.ok(cleanError('x'.repeat(500)).length <= 120);
  assert.equal(cleanName(SECRET), 'hidden name');
  assert.equal(cleanName('  github\u0007 '), 'github');
  assert.equal(serverKey('claude.ai Gmail'), 'claude_ai_Gmail');
  assert.equal(serverKey('plugin:cloudflare:cloudflare'), 'plugin_cloudflare_cloudflare');
});

// ---------- states ----------

const byName = (v, n) => v.servers.find(r => r.name === n || r.key === n);

test('zero servers: an empty, honest view', () => {
  const s = createMcpState();
  const v = s.view(1);
  assert.deepEqual([v.connected, v.total, v.servers.length], [0, 0, 0]);
  assert.match(M.emptyText(v), /not reported/);
  s.start(1, T0); s.apply(1, parseMcpLine(tools([])));
  assert.match(M.emptyText(s.view(1)), /reports no MCP servers/);
  assert.equal(M.count(s.view(1)), '0/0');
  assert.equal(M.overall(s.view(1)), 'gray');
});

test('connected, failed, sign-in needed and connecting each get their own state and words', () => {
  const s = createMcpState(); s.start(1, T0);
  s.apply(1, parseMcpLine(tools(['mcp__github__a', 'mcp__github__b'], {
    needsAuthMcpServers: ['notion'], pendingMcpServers: ['linear'],
    failedMcpServers: [{ name: 'claude.ai Cloudflare', errorCode: '410', error: 'HTTP 410: Error POSTing to https://x.example/sse {"request_id":"req_1234567890"}', willRetry: 'on_reach' }],
  })));
  const v = s.view(1);
  assert.equal(byName(v, 'github').status, 'connected'); assert.equal(byName(v, 'github').tools, 2);
  assert.equal(byName(v, 'notion').status, 'auth');
  assert.equal(byName(v, 'linear').status, 'connecting');
  const f = byName(v, 'claude.ai Cloudflare');
  assert.equal(f.status, 'failed'); assert.equal(f.errorCode, '410'); assert.equal(f.scope, 'claude.ai');
  assert.equal(M.errorLine(f), 'code 410 · HTTP 410: Error POSTing to an address · retries on reach');
  assert.deepEqual([v.connected, v.total], [1, 4]);
  assert.equal(M.overall(v), 'red');
  const words = new Set(Object.values(M.STATUS).map(x => x[1]));
  assert.equal(words.size, 9, 'every state has different text, so colour is never the only signal');
  assert.deepEqual(['connected', 'failed', 'auth', 'connecting', 'disabled', 'unknown', 'stale', 'disconnected', 'configured'].map(k => M.status(k)[0]), ['green', 'red', 'amber', 'amber', 'gray', 'gray', 'gray', 'red', 'gray']);
  assert.equal(M.status('configured')[1], 'Configured');
});

test('disconnect and recovery follow the session reports', () => {
  const s = createMcpState(); s.start(1, T0);
  s.apply(1, parseMcpLine(tools(['mcp__db__q'])));
  s.apply(1, parseMcpLine(line({ type: 'deferred_tools_delta', addedNames: [], removedNames: ['mcp__db__q'] })));
  assert.equal(byName(s.view(1), 'db').status, 'disconnected');
  s.apply(1, parseMcpLine(tools([], { pendingMcpServers: ['db'] })));
  assert.equal(byName(s.view(1), 'db').status, 'connecting');
  s.apply(1, parseMcpLine(tools(['mcp__db__q'])));
  assert.equal(byName(s.view(1), 'db').status, 'connected', 'off the pending list again and its tools are back');
  // Leaving the failed list clears the failure.
  s.apply(1, parseMcpLine(tools([], { failedMcpServers: [{ name: 'db', error: 'closed' }] })));
  assert.equal(byName(s.view(1), 'db').status, 'failed');
  s.apply(1, parseMcpLine(tools([])));
  assert.equal(byName(s.view(1), 'db').status, 'connected');
});

test('stale: the session ended, or the report came from an earlier run of a resumed conversation', () => {
  const s = createMcpState();
  s.apply(1, parseMcpLine(tools(['mcp__old__x'], { ts: '2026-12-01T00:00:00.000Z' })));
  s.start(1, T0);
  const r = byName(s.view(1), 'old');
  assert.equal(r.status, 'stale'); assert.equal(r.was, 'connected');
  assert.match(M.details(r, T0), /last said: connected/);
  s.apply(1, parseMcpLine(tools(['mcp__old__x'])));
  assert.equal(byName(s.view(1), 'old').status, 'connected', 'reported again by this run');
  s.end(1, Date.now());
  assert.equal(byName(s.view(1), 'old').status, 'stale');
  assert.equal(s.view(1).connected, 0);
});

test('the same server in two sessions keeps two separate states', () => {
  const s = createMcpState(); s.start(1, T0); s.start(2, T0);
  s.apply(1, parseMcpLine(tools(['mcp__github__a'])));
  s.apply(2, parseMcpLine(tools([], { failedMcpServers: [{ name: 'github', error: 'spawn failed' }] })));
  assert.equal(byName(s.view(1), 'github').status, 'connected');
  assert.equal(byName(s.view(2), 'github').status, 'failed');
  s.forget(2);
  assert.equal(s.view(2).total, 0);
  assert.equal(byName(s.view(1), 'github').status, 'connected');
});

test('use is activity only: it never makes a server connected', () => {
  const s = createMcpState(); s.start(1, T0);
  assert.deepEqual(s.activity(1, 'mcp__github__create_issue', T0 + 5), { key: 'github', created: true });
  assert.deepEqual(s.activity(1, 'mcp__github__create_issue', T0 + 6), { key: 'github', created: false });
  assert.equal(s.activity(1, 'Read', T0), null);
  const r = byName(s.view(1), 'github');
  assert.equal(r.status, 'unknown'); assert.equal(r.activityAt, T0 + 6);
  s.apply(1, parseMcpLine(tools([], { failedMcpServers: [{ name: 'github', error: 'x' }] })));
  s.activity(1, 'mcp__github__x', T0 + 9);
  assert.equal(byName(s.view(1), 'github').status, 'failed');
});

test('defect: a server that offers only its sign-in tools is "sign-in needed", not connected (seen in a real transcript)', () => {
  // The real shape: no needsAuthMcpServers key at all, and two tools per server that is waiting for sign-in.
  const s = createMcpState(); s.start(1, T0);
  s.apply(1, parseMcpLine(line({ type: 'deferred_tools_delta', addedNames: ['mcp__claude_ai_Linear__authenticate', 'mcp__claude_ai_Linear__complete_authentication',
    'mcp__plugin_design_figma__authenticate', 'mcp__plugin_design_figma__complete_authentication', 'mcp__claude_ai_Gmail__send', 'mcp__claude_ai_Gmail__search'], removedNames: [] })));
  const v = s.view(1);
  assert.equal(byName(v, 'claude.ai Linear').status, 'auth');
  assert.equal(byName(v, 'claude.ai Linear').tools, null, 'sign-in tools are not counted as tools');
  assert.equal(byName(v, 'plugin:design:figma').status, 'auth');
  assert.equal(byName(v, 'plugin:design:figma').scope, 'plugin');
  assert.equal(byName(v, 'claude.ai Gmail').status, 'connected');
  assert.equal(byName(v, 'claude.ai Gmail').scope, 'claude.ai');
  assert.deepEqual([v.connected, v.total], [1, 3]);
  // After signing in, the real tools arrive and the sign-in tools go.
  s.apply(1, parseMcpLine(line({ type: 'deferred_tools_delta', addedNames: ['mcp__claude_ai_Linear__list_issues'], removedNames: ['mcp__claude_ai_Linear__authenticate', 'mcp__claude_ai_Linear__complete_authentication'] })));
  assert.equal(byName(s.view(1), 'claude.ai Linear').status, 'connected');
});

test('tool calls and tool results are not parsed at all; only the two report types are', () => {
  assert.equal(parseMcpLine(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'mcp__github__issue', input: { x: 'McpServers' } }] } })), null);
  assert.equal(parseMcpLine(JSON.stringify({ type: 'user', toolUseResult: 'x'.repeat(10_000) + 'mcp__a__b' })), null);
});

test('bounded: at most 100 servers per session', () => {
  const s = createMcpState(); s.start(1, T0);
  s.apply(1, parseMcpLine(tools(Array.from({ length: 300 }, (_, i) => `mcp__s${i}__t`))));
  assert.equal(s.view(1).total, 100);
  assert.equal(s.stats().servers, 100);
});

// ---------- config discovery ----------

function fakeHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-mcp-home-'));
  const cwd = path.join(home, 'proj'); fs.mkdirSync(path.join(cwd, '.claude'), { recursive: true });
  fs.mkdirSync(path.join(home, '.claude'));
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({
    mcpServers: { notion: { type: 'http', url: `https://mcp.notion.example/mcp?k=${SECRET}`, headers: { Authorization: `Bearer ${SECRET}` } } },
    projects: { [cwd.replace(/\\/g, '/')]: { mcpServers: { db: { command: 'node', args: ['--password', SECRET], env: { DB_PASSWORD: SECRET } } }, disabledMcpServers: ['db'] } },
  }));
  fs.writeFileSync(path.join(cwd, '.mcp.json'), JSON.stringify({ mcpServers: { shared: { type: 'sse', url: 'https://internal.example/sse' }, approved: { command: 'x' } } }));
  fs.writeFileSync(path.join(cwd, '.claude', 'settings.local.json'), JSON.stringify({ enabledMcpjsonServers: ['approved'] }));
  return { home, cwd };
}

test('config discovery keeps only name, scope, transport and disabled; configured is never connected', () => {
  const { home, cwd } = fakeHome();
  const cfg = createConfigReader({ cwd, home, claudeDir: path.join(home, '.claude') })();
  const by = Object.fromEntries(cfg.servers.map(s => [s.name, s]));
  assert.deepEqual(by.notion, { name: 'notion', scope: 'user', transport: 'http', disabled: false });
  assert.deepEqual(by.db, { name: 'db', scope: 'local', transport: 'stdio', disabled: true });
  assert.equal(by.shared.disabled, true, 'a project server nobody approved is not loaded');
  assert.equal(by.approved.disabled, false);
  const text = JSON.stringify(cfg);
  for (const leak of [SECRET, 'Bearer', 'notion.example', 'internal.example', 'password', 'DB_PASSWORD', 'node', 'args']) assert.ok(!text.includes(leak), leak);
  const v = createMcpState().view(1, { config: cfg });
  assert.equal(byName(v, 'notion').status, 'configured', 'listed in a config file is its own state, not unknown and not connected');
  assert.equal(byName(v, 'db').status, 'disabled');
  assert.equal(v.connected, 0);
  assert.match(M.details(byName(v, 'notion')), /not reported by this session/);
  fs.rmSync(home, { recursive: true, force: true });
});

test('configured: a listed server stays configured until the session itself says otherwise', () => {
  const config = { servers: [{ name: 'github', scope: 'user', transport: 'stdio', disabled: false }] };
  const s = createMcpState(); s.start(1, T0);
  s.activity(1, 'mcp__github__x', T0 + 1);
  assert.equal(byName(s.view(1, { config }), 'github').status, 'configured', 'use is not a report');
  assert.equal(byName(s.view(1), 'github').status, 'unknown', 'not listed anywhere: unknown');
  s.apply(1, parseMcpLine(tools([], { failedMcpServers: [{ name: 'github', error: 'x' }] })));
  assert.equal(byName(s.view(1, { config }), 'github').status, 'failed');
  assert.equal(s.view(1, { config }).connected, 0);
});

test('config discovery survives missing and broken files', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-mcp-empty-'));
  assert.deepEqual(createConfigReader({ cwd: home, home, claudeDir: path.join(home, '.claude') })().servers, []);
  fs.writeFileSync(path.join(home, '.claude.json'), '{ not json');
  fs.writeFileSync(path.join(home, '.mcp.json'), JSON.stringify({ mcpServers: ['a', 'b'] }));
  assert.deepEqual(createConfigReader({ cwd: home, home, claudeDir: path.join(home, '.claude') })().servers, []);
  fs.rmSync(home, { recursive: true, force: true });
});

// ---------- the manual probe ----------

const PROBE_OUT = [
  'Checking MCP server health…', '',
  `github: npx -y @mcp/github --token ${SECRET} - ✔ Connected`,
  'claude.ai Linear: https://mcp.linear.example/mcp - ! Needs authentication',
  'claude.ai Cloudflare Developer Platform: https://bindings.example/sse (HTTP) - ✘ Failed to connect — HTTP 410: Error POSTing to endpoint: {"type":"error","request_id":"req_011ChABCDEFGH"}',
  'plugin:design:gmail: https://x.example - Not configured',
  'garbage line without the parts', ': - ✔ Connected',
].join('\n');

test('probe output keeps name and status only; the command or address is dropped', () => {
  const p = parseProbe(PROBE_OUT);
  assert.deepEqual(p.map(x => [x.name, x.status]), [['github', 'connected'], ['claude.ai Linear', 'auth'], ['claude.ai Cloudflare Developer Platform', 'failed'], ['plugin:design:gmail', 'disabled']]);
  assert.equal(p[2].error, 'HTTP 410: Error POSTing to endpoint');
  const text = JSON.stringify(p);
  for (const leak of [SECRET, 'npx', 'linear.example', 'request_id', 'token']) assert.ok(!text.includes(leak), leak);
  assert.deepEqual(parseProbe(undefined), []);
});

test('probe: exactly `mcp list`, API keys removed, missing CLI, timeouts and unreadable output reported', async () => {
  const calls = [];
  const ok = await runProbe({ command: 'claude', cwd: os.tmpdir(), env: { ANTHROPIC_API_KEY: 'x', PATH: 'p' }, run: async (c, a, o) => { calls.push([c, a, o.env]); return { stdout: PROBE_OUT, code: 0 }; } });
  assert.deepEqual(calls[0][1], ['mcp', 'list'], 'no prompt, no -p: nothing that asks a model');
  assert.equal(calls[0][2].ANTHROPIC_API_KEY, undefined);
  assert.equal(ok.ok, true); assert.equal(ok.servers.length, 4);
  assert.equal((await runProbe({ run: async () => ({ error: Object.assign(new Error('x'), { code: 'ENOENT' }) }) })).problem, 'missing-cli');
  assert.equal((await runProbe({ run: async () => ({ error: Object.assign(new Error('x'), { code: 'ETIMEDOUT' }) }) })).problem, 'timeout');
  assert.equal((await runProbe({ run: async () => ({ stdout: '\u0000\u0001 nonsense', code: 1 }) })).problem, 'unreadable');
  assert.equal((await runProbe({ run: async () => ({ stdout: 'No MCP servers configured.', code: 0 }) })).ok, true);
  assert.match(M.probeProblem({ problem: 'missing-cli' }), /not found/);
});

test('a probe result is shown beside the session state, labelled as a separate check, and never replaces it', () => {
  const s = createMcpState(); s.start(1, T0);
  s.apply(1, parseMcpLine(tools([], { failedMcpServers: [{ name: 'github', error: 'x' }] })));
  const v = s.view(1, { probe: { at: T0, servers: parseProbe(PROBE_OUT) } });
  const gh = byName(v, 'github');
  assert.equal(gh.status, 'failed', 'the session says failed; a separate process connecting does not change that');
  assert.equal(gh.probe.status, 'connected');
  assert.match(M.probeLine(gh, T0 + 120_000), /^Separate check 2 min ago: Connected\. Not this session\.$/);
  assert.equal(byName(v, 'claude.ai Linear').status, 'unknown');
  assert.equal(byName(v, 'claude.ai Linear').source, 'probe');
  assert.equal(v.connected, 0);
});

test('model: provider badges, filters, search and times', () => {
  assert.equal(M.provider('claude.ai Gmail').mark, 'Gm');
  assert.equal(M.provider('plugin:design:figma').mark, 'Fi');
  assert.equal(M.provider('my-own-server'), null, 'unknown providers get the generic icon');
  const rows = [{ name: 'github', status: 'connected', scope: 'user' }, { name: 'notion', status: 'auth' }, { name: 'db', status: 'disabled' }, { name: 'old', status: 'stale' }];
  assert.deepEqual(M.filter(rows, { which: 'ok' }).map(r => r.name), ['github']);
  assert.deepEqual(M.filter(rows, { which: 'problem' }).map(r => r.name), ['notion']);
  assert.deepEqual(M.filter(rows, { which: 'quiet' }).map(r => r.name), ['db', 'old']);
  assert.deepEqual(M.filter(rows, { query: 'NOT' }).map(r => r.name), ['notion']);
  assert.deepEqual(M.filter(rows, { query: 'your account' }).map(r => r.name), ['github']);
  assert.equal(M.ago(1000, 1000), 'just now'); assert.equal(M.ago(0, 3_600_000 * 3), '3 h ago'); assert.equal(M.ago(null), null);
});

// ---------- through a real dashboard ----------

let dock, port, stateDir, ws, frames, home, probeCalls = 0, probeReply;
const removeLater = async dir => { await new Promise(r => setTimeout(r, 1500)); for (let i = 0; i < 30; i++) { try { fs.rmSync(dir, { recursive: true, force: true }); return; } catch { await new Promise(r => setTimeout(r, 200)); } } }; // Windows frees a stopped terminal's folder a moment later
const until = async (fn, ms = 6000) => { for (let i = 0; i < ms / 50; i++) { if (fn()) return true; await new Promise(r => setTimeout(r, 50)); } return false; };
const post = (session, body) => new Promise(resolve => {
  const data = Buffer.from(JSON.stringify(body));
  const req = http.request({ host: '127.0.0.1', port, path: '/event', method: 'POST', agent: false, headers: { 'content-length': data.length, 'x-claude-glass-token': dock.hookToken, 'x-claude-glass-session': session } }, res => { res.resume(); resolve(res.statusCode); });
  req.end(data);
});
const lastMcp = () => [...frames].reverse().find(f => f.t === 'mcp');
const sessionView = tab => lastMcp()?.sessions.find(s => s.tab === tab);

before(async () => {
  stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-mcp-'));
  ({ home } = fakeHome());
  dock = createDock({ port: 0, stateDir, command: process.execPath, args: ['-e', 'console.log("ready");setInterval(()=>{},1000)'], cwd: path.join(home, 'proj'), projectsRoot: path.join(stateDir, 'projects'), mcpHome: home,
    mcpProbeRun: async (c, a) => { probeCalls += 1; assert.deepEqual(a, ['mcp', 'list']); return probeReply; } });
  ({ port } = await dock.start());
  ws = new WebSocket(`ws://127.0.0.1:${port}/`, { headers: { Origin: `http://127.0.0.1:${port}` } });
  frames = [];
  ws.on('message', m => frames.push(JSON.parse(m.toString())));
  await new Promise(r => ws.on('open', r));
  ws.send(JSON.stringify({ t: 'hello', token: dock.pageToken, cols: 100, rows: 30, scope: 'dock' }));
  await until(() => dock.tabCount === 1);
  ws.send(JSON.stringify({ t: 'tab-new', cols: 100, rows: 30 }));
  await until(() => dock.tabCount === 2);
});
after(async () => { ws.close(); await dock.close(); await removeLater(stateDir); await removeLater(home); });

test('end to end: each tab shows its own session reports, with config merged in and no secrets', async () => {
  const s = dock.tabSessions, dir = path.join(stateDir, 'projects', 'p'); fs.mkdirSync(dir, { recursive: true });
  const t1 = path.join(dir, 'one.jsonl'), t2 = path.join(dir, 'two.jsonl');
  const now = () => new Date().toISOString();
  fs.writeFileSync(t1, tools(['mcp__notion__search', 'mcp__github__issue'], { ts: now() }) + '\n');
  fs.writeFileSync(t2, tools([], { ts: now(), failedMcpServers: [{ name: 'notion', errorCode: '401', error: `Bearer ${SECRET} rejected by https://mcp.notion.example` }] }) + '\n');
  await post(s.get(1), { hook_event_name: 'UserPromptSubmit', prompt: 'hi', session_id: 'a1', transcript_path: t1 });
  await post(s.get(2), { hook_event_name: 'UserPromptSubmit', prompt: 'hi', session_id: 'b2', transcript_path: t2 });
  assert.ok(await until(() => sessionView(1)?.connected === 2 && byName(sessionView(2) || { servers: [] }, 'notion')?.status === 'failed'), 'both tabs reported');
  const v1 = sessionView(1), v2 = sessionView(2);
  assert.equal(byName(v1, 'notion').status, 'connected');
  assert.equal(byName(v1, 'notion').scope, 'user');
  assert.equal(byName(v1, 'notion').transport, 'http');
  assert.equal(byName(v1, 'db').status, 'disabled');
  assert.equal(byName(v2, 'notion').errorCode, '401');
  assert.equal(byName(v2, 'github'), undefined, 'only tab 1 reported github: it does not appear in tab 2 at all');
  const all = JSON.stringify(frames.filter(f => f.t === 'mcp'));
  for (const leak of [SECRET, 'Bearer', 'notion.example', 'internal.example', 'DB_PASSWORD', 'password']) assert.ok(!all.includes(leak), leak);

  // Recovery in tab 2 does not touch tab 1.
  fs.appendFileSync(t2, tools(['mcp__notion__search'], { ts: now() }) + '\n');
  assert.ok(await until(() => byName(sessionView(2), 'notion').status === 'connected'));
  // A disconnect in tab 1.
  fs.appendFileSync(t1, line({ type: 'deferred_tools_delta', addedNames: [], removedNames: ['mcp__github__issue'] }, now()) + '\n');
  assert.ok(await until(() => byName(sessionView(1), 'github')?.status === 'disconnected'));
  assert.equal(byName(sessionView(2), 'notion').status, 'connected');
});

test('end to end: an MCP tool call pulses its server without changing its state', async () => {
  const before = byName(sessionView(1), 'github').status;
  await post(dock.tabSessions.get(1), { hook_event_name: 'PreToolUse', tool_name: 'mcp__github__issue', tool_input: { title: SECRET }, session_id: 'a1' });
  assert.ok(await until(() => frames.some(f => f.t === 'mcp-activity' && f.tab === 1 && f.key === 'github')));
  const act = frames.find(f => f.t === 'mcp-activity');
  assert.deepEqual(Object.keys(act).sort(), ['at', 'key', 't', 'tab'], 'no tool arguments');
  await until(() => byName(sessionView(1), 'github').activityAt);
  assert.equal(byName(sessionView(1), 'github').status, before);
  // Another window's MCP call (no dashboard session) changes nothing here.
  const n = frames.filter(f => f.t === 'mcp-activity').length;
  await post('', { hook_event_name: 'PreToolUse', tool_name: 'mcp__github__issue', session_id: 'zz' });
  await new Promise(r => setTimeout(r, 200));
  assert.equal(frames.filter(f => f.t === 'mcp-activity').length, n);
});

test('end to end: nothing runs in the background; the probe runs only when asked, once at a time', async () => {
  assert.equal(probeCalls, 0, 'connecting, reports, tool calls and refresh start no process');
  ws.send(JSON.stringify({ t: 'mcp-refresh' }));
  await new Promise(r => setTimeout(r, 200));
  assert.equal(probeCalls, 0);
  probeReply = { stdout: PROBE_OUT, code: 0 };
  ws.send(JSON.stringify({ t: 'mcp-probe' })); ws.send(JSON.stringify({ t: 'mcp-probe' }));
  assert.ok(await until(() => lastMcp()?.probe.at && !lastMcp().probe.running));
  assert.equal(probeCalls, 1, 'a second click while one runs is ignored');
  assert.equal(byName(sessionView(1), 'github').probe.status, 'connected');
  assert.equal(byName(sessionView(1), 'github').status, 'disconnected', 'the session state is kept');
  assert.ok(!JSON.stringify(lastMcp()).includes(SECRET));
  probeReply = { error: Object.assign(new Error('nope'), { code: 'ENOENT' }) };
  ws.send(JSON.stringify({ t: 'mcp-probe' }));
  assert.ok(await until(() => lastMcp()?.probe.problem === 'missing-cli'));
});

test('end to end: a closed tab and its servers are forgotten', async () => {
  ws.send(JSON.stringify({ t: 'tab-close', tab: 2 }));
  assert.ok(await until(() => dock.tabCount === 1 && !sessionView(2)));
  assert.equal(dock.bufferStats().mcp.sessions, 1);
});

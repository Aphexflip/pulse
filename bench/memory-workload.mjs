// Sustained-load memory test for the dashboard server. Reproducible: same workload every run, no AI calls, a
// throwaway state folder and port, never the real dashboard's.
//
//   node bench/memory-workload.mjs [minutes=5] [--snapshots]
//
// Workload, every second: ~40 hook events (this dashboard's tabs and other windows), 5 status-line posts, 20 new
// transcript requests (some with helper files), a page connected the whole time, tabs opened and closed every 30 s.
// Prints one JSON line per sample and a summary with the heap slope after warm-up.
import { fork } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';

const here = path.dirname(fileURLToPath(import.meta.url));
const minutes = Number(process.argv[2]) || 5;
const snapshots = process.argv.includes('--snapshots');
// --no-terminal: the same events, statuses and transcripts, but no terminal is ever started. Separates terminal memory.
const noTerminal = process.argv.includes('--no-terminal');
// --no-churn: one terminal for the whole run, never a new tab. Separates the cost of starting terminals.
const noChurn = process.argv.includes('--no-churn');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-memload-'));
const stateDir = path.join(root, 'state'), projectsRoot = path.join(root, 'projects');
fs.mkdirSync(path.join(projectsRoot, 'proj'), { recursive: true });

const child = fork(path.join(here, 'dock-under-test.mjs'), [stateDir, projectsRoot], { execArgv: ['--expose-gc'] });
const ask = m => new Promise(r => { const on = x => { if (x.t === m.t) { child.off('message', on); r(x); } }; child.on('message', on); child.send(m); });
const info = await new Promise(r => child.once('message', r));
const { port } = info;

const agent = new http.Agent({ keepAlive: true, maxSockets: 8 });
const post = (url, session, body) => new Promise(resolve => {
  const data = Buffer.from(JSON.stringify(body));
  const headers = { 'content-length': data.length, 'x-claude-glass-token': info.hookToken };
  if (session) headers['x-claude-glass-session'] = session;
  const req = http.request({ host: '127.0.0.1', port, path: url, method: 'POST', agent, headers }, res => { res.resume(); res.on('end', resolve); });
  req.on('error', resolve);
  req.end(data);
});

const ws = new WebSocket(`ws://127.0.0.1:${port}/`, { headers: { Origin: `http://127.0.0.1:${port}` } });
let received = 0;
ws.on('message', () => { received += 1; });
await new Promise(r => ws.on('open', r));
ws.send(JSON.stringify({ t: 'hello', token: info.pageToken, scope: 'all', cols: 120, rows: 40, ...(noTerminal ? { terminal: false } : {}) }));

let tabs = [[1, info.dockSession]], n = 0, reqId = 0, sent = 0;
const transcripts = new Map(); // tab -> file
const line = (id, helper) => JSON.stringify({ type: 'assistant', isSidechain: helper, timestamp: new Date().toISOString(), uuid: 'u' + id, message: { id: 'msg_' + id, content: [{ type: 'thinking', thinking: 'planning step ' + id }, { type: 'text', text: 'Done with step ' + id }], usage: { input_tokens: 1200, output_tokens: 340, cache_read_input_tokens: 50_000, cache_creation_input_tokens: 800 } } }) + '\n';

async function second() {
  n += 1;
  const jobs = [];
  for (let i = 0; i < 40; i++) {
    const [tab, session] = tabs[i % tabs.length];
    const other = i % 4 === 3; // a quarter come from other Claude Code windows
    const sid = other ? 'other' + (n % 50) : 'tab' + tab + 'sess';
    const tool = ['Read', 'Edit', 'Bash', 'Grep'][i % 4];
    const ev = i % 10 === 0 ? { hook_event_name: 'UserPromptSubmit', prompt: 'step ' + n + ' please continue with the work', session_id: sid, cwd: root }
      : { hook_event_name: i % 2 ? 'PostToolUse' : 'PreToolUse', tool_name: tool, tool_use_id: `t${n}_${i - (i % 2)}`, tool_input: tool === 'Bash' ? { command: 'npm test -- --grep case' + (n % 200) } : { file_path: path.join(root, 'src', `f${n % 300}.js`), old_string: 'a', new_string: 'b' }, session_id: sid, cwd: root };
    if (i === 39) ev.hook_event_name = 'Stop';
    jobs.push(post('/event', other ? '' : session, ev));
  }
  for (const [tab, session] of tabs) {
    let file = transcripts.get(tab);
    if (!file) { file = path.join(projectsRoot, 'proj', `s${tab}-${n}.jsonl`); fs.writeFileSync(file, ''); transcripts.set(tab, file); }
    jobs.push(post('/statusline', session, { transcript_path: file, model: { display_name: 'Test' }, context_window: { used_percentage: (n % 90) + 5, context_window_size: 200_000 }, rate_limits: { five_hour: { used_percentage: Math.min(99, n / 10), resets_at: Math.floor(Date.now() / 1000) + 3600 } } }));
    let chunk = '';
    for (let k = 0; k < Math.ceil(20 / tabs.length); k++) chunk += line(++reqId, false);
    fs.appendFileSync(file, chunk);
    if (n % 5 === 0) { const dir = file.replace(/\.jsonl$/, ''), sub = path.join(dir, 'subagents'); fs.mkdirSync(sub, { recursive: true }); fs.appendFileSync(path.join(sub, 'agent-1.jsonl'), line(++reqId, true)); }
  }
  sent += jobs.length;
  await Promise.all(jobs);
  // Tabs come and go, as they do in a working day.
  if (n % 30 === 10 && !noTerminal && !noChurn) ws.send(JSON.stringify({ t: 'tab-new', cols: 120, rows: 40 }));
  if (n % 30 === 25 && tabs.length > 1) { const [gone] = tabs.at(-1); ws.send(JSON.stringify({ t: 'tab-close', tab: gone })); transcripts.delete(gone); }
  if (n % 7 === 0) ws.send(JSON.stringify({ t: 'focus', tab: tabs[n % tabs.length][0] }));
}

const samples = [];
async function sample(label) {
  const s = await ask({ t: 'sample' });
  tabs = s.tabs.length ? s.tabs : tabs;
  const row = { label, sec: n, rssMB: +(s.rss / 1048576).toFixed(1), heapMB: +(s.heapUsed / 1048576).toFixed(2), heapTotalMB: +(s.heapTotal / 1048576).toFixed(1), arrayBuffersMB: +(s.arrayBuffers / 1048576).toFixed(2), externalMB: +(s.external / 1048576).toFixed(2), buffers: s.buffers, sent, received };
  samples.push(row);
  console.log(JSON.stringify(row));
}

await new Promise(r => setTimeout(r, 1500));
await sample('start');
if (snapshots) console.log('snapshot', (await ask({ t: 'snapshot', dir: root, label: 'start' })).file);
const end = Date.now() + minutes * 60_000;
const cpu0 = process.cpuUsage();
while (Date.now() < end) {
  const t0 = Date.now();
  await second();
  if (n % 15 === 0) await sample('run');
  await new Promise(r => setTimeout(r, Math.max(0, 1000 - (Date.now() - t0))));
}
await sample('end');
if (snapshots) console.log('snapshot', (await ask({ t: 'snapshot', dir: root, label: 'end' })).file);

// Heap slope after the first third (warm-up), by least squares, in MB per hour.
const warm = samples.filter(s => s.sec >= n / 3);
const xs = warm.map(s => s.sec), ys = warm.map(s => s.heapMB);
const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
const slope = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / (xs.reduce((a, x) => a + (x - mx) ** 2, 0) || 1);
console.log(JSON.stringify({ summary: true, seconds: n, eventsSent: sent, framesReceived: received, heapStartMB: samples[0].heapMB, heapEndMB: samples.at(-1).heapMB, rssStartMB: samples[0].rssMB, rssEndMB: samples.at(-1).rssMB, heapSlopeMBperHour: +(slope * 3600).toFixed(2), driverCpuS: +((process.cpuUsage(cpu0).user) / 1e6).toFixed(1), folder: snapshots ? root : undefined }));

ws.close(); child.send({ t: 'stop' }); await new Promise(r => { child.once('exit', r); setTimeout(r, 5000); }); agent.destroy();
if (!snapshots) fs.rmSync(root, { recursive: true, force: true });
process.exit(0);

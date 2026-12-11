// Performance measurements. Port 0 and throwaway folders only; no AI calls.
//   node bench/perf.mjs
// Prints one JSON line per measurement.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return +s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(1); };
const out = o => console.log(JSON.stringify(o));
const run = (args, env, input) => new Promise(r => { const t = process.hrtime.bigint(); const c = spawn(process.execPath, args, { env: { ...process.env, ...env } }); c.on('exit', () => r(Number(process.hrtime.bigint() - t) / 1e6)); c.stdin.end(input); });

// ---- 1. hook: time from start to exit, with a stand-in server, against bare node ----
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-perf-hook-'));
  const srv = http.createServer((q, s) => { q.resume(); q.on('end', () => s.writeHead(204).end()); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  fs.writeFileSync(path.join(dir, 'runtime.json'), JSON.stringify({ port: srv.address().port, token: 't', pid: process.pid }));
  const env = { CLAUDE_GLASS_HOME: dir, PULSE_HOME: '' };
  const small = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: 'a.js' }, session_id: 's' });
  const big = JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: 'a.js' }, tool_response: { content: 'x'.repeat(2 * 1024 * 1024) }, session_id: 's' });
  const hook = path.join(root, 'hooks', 'pulse-hook.mjs');
  const bare = [], s = [], b = [];
  for (let i = 0; i < 15; i++) { bare.push(await run(['-e', '0'], env, '')); s.push(await run([hook], env, small)); b.push(await run([hook], env, big)); }
  out({ measure: 'hook-ms', bareNodeP50: pct(bare, 0.5), smallEventP50: pct(s, 0.5), smallEventP95: pct(s, 0.95), twoMBResultP50: pct(b, 0.5), twoMBResultP95: pct(b, 0.95), runs: 15 });
  srv.close(); fs.rmSync(dir, { recursive: true, force: true });
}

process.exit(0);

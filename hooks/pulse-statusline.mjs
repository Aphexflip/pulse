// Status line for the Pulse terminal only (passed with `claude --settings`). It sends Claude Code's session
// summary to the local Pulse server and prints nothing, so no status line appears. It never fails loudly.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const done = () => process.exit(0);
setTimeout(done, 1500).unref();

let runtime;
const home = process.env.PULSE_HOME || process.env.CLAUDE_GLASS_HOME || (() => {
  const fresh = path.join(os.homedir(), '.pulse'), old = path.join(os.homedir(), '.claude-glass');
  return !fs.existsSync(fresh) && fs.existsSync(old) ? old : fresh; // same rule as homeDir() in server/env.mjs
})();
try { runtime = JSON.parse(fs.readFileSync(path.join(home, 'runtime.json'), 'utf8')); } catch { done(); }

const chunks = [];
process.stdin.on('data', c => chunks.push(c));
// If the Pulse that wrote these details has gone, something else may be on its port now: send it nothing.
const gone = pid => { try { process.kill(pid, 0); return false; } catch (e) { return e.code !== 'EPERM'; } };
process.stdin.on('end', () => {
  const body = Buffer.concat(chunks);
  if (!body.length || !runtime || (runtime.pid && gone(runtime.pid))) return done();
  const req = http.request({ host: '127.0.0.1', port: runtime.port, path: '/statusline', method: 'POST', timeout: 800,
    headers: { 'content-type': 'application/json', 'content-length': body.length, 'x-claude-glass-token': runtime.token, 'x-claude-glass-session': process.env.PULSE_SESSION || process.env.CLAUDE_GLASS_SESSION || '' } }, res => { res.resume(); res.on('end', done); });
  req.on('error', done); req.on('timeout', () => { req.destroy(); done(); });
  req.end(body);
});
process.stdin.on('error', done);

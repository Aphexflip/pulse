// Opens the Pulse page in its own window when you start it, like `claude` just starting.
import fs from 'node:fs';
import { envVar } from './env.mjs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { systemExe } from './system.mjs';

/** The command that opens `url`: an app-style Edge window on Windows when Edge is there, else the default browser. */
export function openCommand(platform, url, { edgePath = null } = {}) {
  if (platform === 'win32') return edgePath ? { cmd: edgePath, args: [`--app=${url}`] } : { cmd: systemExe('cmd'), args: ['/c', 'start', '', url] };
  if (platform === 'darwin') return { cmd: 'open', args: [url] };
  return { cmd: 'xdg-open', args: [url] };
}

export function windowsEdge(env = process.env, exists = fs.existsSync) {
  for (const key of ['ProgramFiles(x86)', 'ProgramFiles']) {
    if (!env[key]) continue;
    const p = path.posix.join(String(env[key]).replace(/\\/g, '/'), 'Microsoft/Edge/Application/msedge.exe');
    if (exists(p)) return p;
  }
  return null;
}

export function shouldOpen(args = [], env = process.env) {
  if (args.includes('--no-open')) return false;
  return envVar('NOBROWSER', env) !== '1';
}

/** Fire and forget: failing to open a window must never stop the server. */
export function openWindow(url, platform = process.platform) {
  try {
    const { cmd, args } = openCommand(platform, url, { edgePath: platform === 'win32' ? windowsEdge() : null });
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
  } catch { /* nothing to do */ }
}

// What an attacker on the same computer, or a booby-trapped project folder, must not be able to do.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { createDock, resolveExe } from '../server/index.mjs';
import { systemExe } from '../server/system.mjs';
import { openCommand } from '../server/open-window.mjs';

const wait = ms => new Promise(r => setTimeout(r, ms));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'glass-sec-'));
async function dockUp(opts = {}) {
  const dir = tmp();
  const dock = createDock({ port: 0, stateDir: dir, cwd: dir, command: process.execPath, noTerminal: true, ...opts });
  const { port } = await dock.start();
  return { dock, port, dir };
}
const get = (port, url) => new Promise(r => http.get({ host: '127.0.0.1', port, path: url }, res => { let b = ''; res.on('data', d => { b += d; }); res.on('end', () => r(b)); }));
const socket = port => new WebSocket(`ws://127.0.0.1:${port}/`, { headers: { Origin: `http://127.0.0.1:${port}` } });
const alive = async port => (await get(port, '/')).includes('<html');

test('no secret can be fetched from the server', async () => {
  const { dock, port } = await dockUp();
  for (const url of ['/', '/stream', '/app.js', '/stream.js']) {
    const body = await get(port, url);
    for (const secret of [dock.pageToken, dock.viewToken, dock.hookToken]) assert.ok(!body.includes(secret), url);
  }
  await dock.close();
});

test('the link to open the dock carries its key after the #, which is never sent to a server', async () => {
  const { dock, port, dir } = await dockUp();
  assert.equal(dock.url, `http://127.0.0.1:${port}/#k=${dock.pageToken}`);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'runtime.json'), 'utf8')).key, dock.pageToken);
  await dock.close();
});

test('the stream address keeps working after a restart', async () => {
  const dir = tmp();
  const a = createDock({ port: 0, stateDir: dir, cwd: dir }), b = createDock({ port: 0, stateDir: dir, cwd: dir });
  assert.equal(a.viewToken, b.viewToken);
  assert.notEqual(a.pageToken, b.pageToken);
});

test('junk and oversized messages do not take the dock down', async () => {
  const { dock, port } = await dockUp();
  for (const frames of [['null'], ['5'], ['{"t":"hello","token":null}'], [JSON.stringify({ t: 'hello', token: dock.pageToken }), 'null', '"x"'], ['x'.repeat(2_000_000)]]) {
    const ws = socket(port);
    ws.on('error', () => {});
    await new Promise(r => ws.on('open', r));
    for (const f of frames) { ws.send(f); await wait(60); }
    ws.terminate();
  }
  await wait(200);
  assert.ok(await alive(port));
  await dock.close();
});

test('a half-sent hook message that is cut off does not take the dock down', async () => {
  const { dock, port } = await dockUp();
  const s = net.connect(port, '127.0.0.1');
  await new Promise(r => s.on('connect', r));
  s.write(`POST /event HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nx-claude-glass-token: ${dock.hookToken}\r\ncontent-length: 500\r\n\r\n{"a":`);
  await wait(150); s.destroy(); await wait(250);
  assert.ok(await alive(port));
  await dock.close();
});

test('Windows tools are started by their full path, never by a bare name', { skip: process.platform !== 'win32' }, () => {
  for (const name of ['where', 'netstat', 'powershell', 'cmd']) {
    const p = systemExe(name);
    assert.ok(path.isAbsolute(p) && /system32/i.test(p) && fs.existsSync(p), p);
  }
  assert.ok(path.isAbsolute(openCommand('win32', 'http://127.0.0.1:1/').cmd));
});

test('a program planted in the project folder is not picked up', { skip: process.platform !== 'win32' }, () => {
  const dir = tmp(), before = process.cwd();
  fs.writeFileSync(path.join(dir, 'glass-planted-tool.exe'), 'not really a program');
  process.chdir(dir);
  try { assert.equal(resolveExe('glass-planted-tool'), null); }
  finally { process.chdir(before); }
});

test('the hook sends nothing once the dock that wrote its details is gone', async () => {
  const { spawn } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const dir = tmp();
  let got = 0;
  const squatter = http.createServer((q, s) => { got++; s.end(); });
  await new Promise(r => squatter.listen(0, '127.0.0.1', r));
  const gone = spawn(process.execPath, ['-e', '']);
  await new Promise(r => gone.on('exit', r));
  fs.writeFileSync(path.join(dir, 'runtime.json'), JSON.stringify({ port: squatter.address().port, token: 't', pid: gone.pid }));
  for (const name of ['pulse-hook.mjs', 'pulse-statusline.mjs']) {
    const child = spawn(process.execPath, [fileURLToPath(new URL('../hooks/' + name, import.meta.url))], { env: { ...process.env, CLAUDE_GLASS_HOME: dir } });
    child.stdin.end('{"prompt":"private"}');
    await new Promise(r => child.on('exit', r));
  }
  assert.equal(got, 0);
  squatter.close();
});

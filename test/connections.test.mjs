import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import { WebSocket } from 'ws';
import { createDock } from '../server/index.mjs';
import { parseNetstat, splitHostPort, isLocalAddress, descendants, summarize, resolveKnown, createConnectionWatcher } from '../server/connections.mjs';

const NETSTAT = [
  'Active Connections',
  '',
  '  Proto  Local Address          Foreign Address        State           PID',
  '  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       1084',
  '  TCP    192.168.1.20:50122     160.79.104.10:443      ESTABLISHED     4242',
  '  TCP    192.168.1.20:50123     160.79.104.10:443      ESTABLISHED     4242',
  '  TCP    192.168.1.20:50130     140.82.112.3:443       ESTABLISHED     4242',
  '  TCP    127.0.0.1:50140        127.0.0.1:47821        ESTABLISHED     4242',
  '  TCP    192.168.1.20:50150     93.184.216.34:443      ESTABLISHED     9999',
  '  TCP    [2606:4700::1]:50160   [2606:4700:4700::1111]:443  ESTABLISHED  4242',
  '  TCP    192.168.1.20:50170     160.79.104.10:443      TIME_WAIT       0',
  '  UDP    0.0.0.0:5353           *:*                                    1884',
].join('\n');

test('splitHostPort handles IPv4, bracketed IPv6 and junk', () => {
  assert.deepEqual(splitHostPort('160.79.104.10:443'), { ip: '160.79.104.10', port: 443 });
  assert.deepEqual(splitHostPort('[2606:4700:4700::1111]:443'), { ip: '2606:4700:4700::1111', port: 443 });
  assert.equal(splitHostPort('*:*'), null);
  assert.equal(splitHostPort(''), null);
  assert.equal(splitHostPort(undefined), null);
});

test('parseNetstat reads TCP rows only and ignores headers, UDP and broken lines', () => {
  const rows = parseNetstat(NETSTAT);
  assert.equal(rows.length, 8);
  assert.deepEqual(rows[1], { local: { ip: '192.168.1.20', port: 50122 }, remote: { ip: '160.79.104.10', port: 443 }, state: 'ESTABLISHED', pid: 4242 });
  assert.ok(rows.every(r => typeof r.pid === 'number'));
  assert.deepEqual(parseNetstat(''), []);
  assert.deepEqual(parseNetstat(undefined), []);
  assert.doesNotThrow(() => parseNetstat('\u0000\u0001 garbage \n TCP only two'));
});

test('isLocalAddress covers loopback, LAN and link-local, and not the public internet', () => {
  for (const ip of ['127.0.0.1', '::1', '10.1.2.3', '192.168.1.20', '172.16.5.5', '172.31.0.1', '169.254.1.1', 'fe80::1', 'fd12:3456::1', '0.0.0.0']) assert.equal(isLocalAddress(ip), true, ip);
  for (const ip of ['160.79.104.10', '140.82.112.3', '172.32.0.1', '2606:4700:4700::1111', '8.8.8.8']) assert.equal(isLocalAddress(ip), false, ip);
});

test('descendants finds a process and everything it started, and survives cycles and junk', () => {
  const tree = [{ ProcessId: 10, ParentProcessId: 1 }, { ProcessId: 11, ParentProcessId: 10 }, { ProcessId: 12, ParentProcessId: 11 }, { ProcessId: 20, ParentProcessId: 1 }, { ProcessId: 30, ParentProcessId: 30 }];
  assert.deepEqual([...descendants(10, tree)].sort((a, b) => a - b), [10, 11, 12]);
  assert.deepEqual([...descendants(99, tree)], [99]);
  assert.deepEqual([...descendants(30, tree)], [30]);
  assert.deepEqual([...descendants(10, null)], [10]);
});

test('summarize groups real connections by destination, labels known hosts, counts local ones, and ignores other processes', () => {
  const labels = new Map([['160.79.104.10', 'api.anthropic.com'], ['140.82.112.3', 'github.com']]);
  const { conns, localCount } = summarize(parseNetstat(NETSTAT), new Set([4242]), labels);
  assert.equal(localCount, 1);
  assert.equal(conns[0].label, 'api.anthropic.com');
  assert.equal(conns[0].count, 2);
  assert.equal(conns[0].isAnthropic, true);
  assert.equal(conns[0].ip, '160.79.104.10');
  assert.equal(conns[0].port, 443);
  assert.deepEqual(conns.map(c => c.label || c.ip), ['api.anthropic.com', 'github.com', '2606:4700:4700::1111']);
  assert.ok(!conns.some(c => c.ip === '93.184.216.34'), 'a different process is not included');
  assert.equal(conns.find(c => c.label === 'github.com').isAnthropic, false);
});

test('summarize with no labels still lists the raw address, and no connections gives an empty list', () => {
  const { conns } = summarize(parseNetstat(NETSTAT), new Set([4242]), new Map());
  assert.equal(conns[0].label, null);
  assert.equal(conns[0].isAnthropic, false);
  assert.deepEqual(summarize([], new Set([1]), new Map()), { conns: [], localCount: 0 });
});

test('the watcher reports only when something changed, and says so when the process has gone', async () => {
  const seen = [];
  let pid = 4242;
  const w = createConnectionWatcher({
    platform: 'win32', getPid: () => pid,
    run: async kind => (kind === 'netstat' ? NETSTAT : JSON.stringify([{ ProcessId: 4242, ParentProcessId: 1 }])),
    resolve: async () => new Map([['160.79.104.10', 'api.anthropic.com']]),
    onChange: s => seen.push(s),
  });
  await w.poll(); await w.poll();
  assert.equal(seen.length, 1, 'the second identical poll is silent');
  assert.equal(seen[0].conns[0].label, 'api.anthropic.com');
  pid = null;
  await w.poll();
  assert.equal(seen.length, 2);
  assert.deepEqual(seen[1].conns, []);
});

test('the watcher never throws when netstat or the process listing fails, and does nothing off Windows', async () => {
  const seen = [];
  const bad = createConnectionWatcher({ platform: 'win32', getPid: () => 1, run: async () => { throw new Error('nope'); }, resolve: async () => new Map(), onChange: s => seen.push(s) });
  await assert.doesNotReject(bad.poll());
  let ran = 0;
  const mac = createConnectionWatcher({ platform: 'darwin', getPid: () => 1, run: async () => { ran++; return ''; }, resolve: async () => new Map(), onChange: s => seen.push(s) });
  await mac.poll();
  assert.equal(ran, 0);
});

test('the server pushes the real connections of the terminal it started', async () => {
  const dock = createDock({
    port: 0, stateDir: os.tmpdir(), cwd: os.tmpdir(), command: process.execPath, args: ['-e', 'setInterval(()=>{},1000)'], writeRuntime: false,
    netPlatform: 'win32', netIntervalMs: 200,
    netRun: async kind => (kind === 'netstat' ? NETSTAT.replace(/4242/g, String(dock.terminalPid || 4242)) : JSON.stringify([])),
    netResolve: async () => new Map([['160.79.104.10', 'api.anthropic.com']]),
  });
  const { port } = await dock.start();
  const ws = new WebSocket(`ws://127.0.0.1:${port}/`, { headers: { Origin: `http://127.0.0.1:${port}` } });
  const net = new Promise(r => ws.on('message', m => { const j = JSON.parse(m.toString()); if (j.t === 'net' && j.conns.length) r(j); }));
  await new Promise(r => ws.on('open', r));
  ws.send(JSON.stringify({ t: 'hello', token: dock.pageToken, cols: 80, rows: 24 }));
  const msg = await Promise.race([net, new Promise((_, rej) => setTimeout(() => rej(new Error('no net message')), 8000))]);
  assert.equal(msg.conns[0].label, 'api.anthropic.com');
  assert.equal(msg.conns[0].isAnthropic, true);
  ws.close(); await dock.close();
});

test('an address shared by several names is labelled api.anthropic.com whichever name is looked up first', async () => {
  for (const order of [['api.anthropic.com', 'console.anthropic.com'], ['console.anthropic.com', 'api.anthropic.com']]) {
    const resolver = { resolve4: async h => (order.includes(h) ? ['160.79.104.10'] : []), resolve6: async () => [] };
    const labels = await resolveKnown(order, resolver);
    assert.equal(labels.get('160.79.104.10'), 'api.anthropic.com', order.join(','));
  }
});

test('a name that fails to resolve is skipped without breaking the others', async () => {
  const resolver = { resolve4: async h => { if (h === 'bad.example') throw new Error('ENOTFOUND'); return ['1.2.3.4']; }, resolve6: async () => { throw new Error('no v6'); } };
  const labels = await resolveKnown(['bad.example', 'github.com'], resolver);
  assert.equal(labels.get('1.2.3.4'), 'github.com');
});

test('any anthropic.com name counts as Anthropic, because the API and the console share addresses', () => {
  const { conns } = summarize(parseNetstat(NETSTAT), new Set([4242]), new Map([['160.79.104.10', 'console.anthropic.com']]));
  assert.equal(conns[0].isAnthropic, true);
  assert.equal(conns[0].label, 'console.anthropic.com');
});

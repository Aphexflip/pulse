import test from 'node:test';
import assert from 'node:assert/strict';
import { openCommand, windowsEdge, shouldOpen } from '../server/open-window.mjs';

const URL_ = 'http://127.0.0.1:47821/';

test('on Windows with Edge it opens an app-style window with no browser chrome', () => {
  const c = openCommand('win32', URL_, { edgePath: 'C:/edge/msedge.exe' });
  assert.equal(c.cmd, 'C:/edge/msedge.exe');
  assert.deepEqual(c.args, ['--app=' + URL_]);
});

test('on Windows without Edge it falls back to the default browser', () => {
  const c = openCommand('win32', URL_, { edgePath: null });
  assert.match(c.cmd, /cmd.exe$/i);
  assert.deepEqual(c.args, ['/c', 'start', '', URL_]);
});

test('macOS and Linux use open and xdg-open', () => {
  assert.deepEqual(openCommand('darwin', URL_), { cmd: 'open', args: [URL_] });
  assert.deepEqual(openCommand('linux', URL_), { cmd: 'xdg-open', args: [URL_] });
});

test('windowsEdge finds Edge in either Program Files folder, and returns null when it is not there', () => {
  const env = { 'ProgramFiles(x86)': 'C:/pf86', ProgramFiles: 'C:/pf' };
  assert.equal(windowsEdge(env, p => p === 'C:/pf86/Microsoft/Edge/Application/msedge.exe'), 'C:/pf86/Microsoft/Edge/Application/msedge.exe');
  assert.equal(windowsEdge(env, p => p === 'C:/pf/Microsoft/Edge/Application/msedge.exe'), 'C:/pf/Microsoft/Edge/Application/msedge.exe');
  assert.equal(windowsEdge(env, () => false), null);
  assert.equal(windowsEdge({}, () => true), null, 'no Program Files variables: nothing to look in');
});

test('shouldOpen is on by default and turned off by --no-open or the environment', () => {
  assert.equal(shouldOpen([], {}), true);
  assert.equal(shouldOpen(['--no-open'], {}), false);
  assert.equal(shouldOpen([], { CLAUDE_GLASS_NOBROWSER: '1' }), false);
  assert.equal(shouldOpen([], { CLAUDE_GLASS_NOBROWSER: '1' }), false);
  assert.equal(shouldOpen([], { CLAUDE_GLASS_NOBROWSER: '0' }), true);
});

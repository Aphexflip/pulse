// The MCP servers window in Chromium and WebKit: real dashboard, a stand-in terminal (no Claude, no AI calls),
// session reports written to a throwaway transcript, and a stand-in for the probe so no real `claude` runs.
import test, { before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, webkit } from 'playwright';
import { createDock } from '../server/index.mjs';

const SECRET = 'sk-ant-api03-' + 'Qw7'.repeat(14);
// Windows frees a stopped terminal's working folder a moment after it ends.
const removeLater = async dir => { await new Promise(r => setTimeout(r, 1500)); for (let i = 0; i < 30; i++) { try { fs.rmSync(dir, { recursive: true, force: true }); return; } catch { await new Promise(r => setTimeout(r, 200)); } } };
const line = a => JSON.stringify({ type: 'attachment', timestamp: new Date().toISOString(), attachment: a });

for (const [name, engine] of [['chromium', chromium], ['webkit', webkit]]) {
  describe(name, () => {
    let dock, port, stateDir, home, browser, page, problems = [], probeCalls = 0, transcript;
    const post = body => new Promise(resolve => {
      const data = Buffer.from(JSON.stringify(body));
      const req = http.request({ host: '127.0.0.1', port, path: '/event', method: 'POST', agent: false, headers: { 'content-length': data.length, 'x-claude-glass-token': dock.hookToken, 'x-claude-glass-session': dock.tabSessions.get(1) } }, res => { res.resume(); resolve(res.statusCode); });
      req.end(data);
    });

    before(async () => {
      stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-mcpb-'));
      home = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-mcpb-home-'));
      const cwd = path.join(home, 'proj'); fs.mkdirSync(cwd);
      fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ mcpServers: { localdb: { command: 'node', env: { PASSWORD: SECRET } }, offline: { type: 'http', url: 'https://x.example' } }, projects: { [cwd.replace(/\\/g, '/')]: { disabledMcpServers: ['offline'] } } }));
      dock = createDock({ port: 0, stateDir, command: process.execPath, args: ['-e', 'console.log("ready");setInterval(()=>{},1000)'], cwd, projectsRoot: path.join(stateDir, 'projects'), mcpHome: home, writeRuntime: false,
        mcpProbeRun: async () => { probeCalls += 1; return { stdout: 'github: npx x - ✔ Connected\nlocaldb: node - ✘ Failed to connect — spawn ENOENT', code: 0 }; } });
      ({ port } = await dock.start());
      browser = await engine.launch();
      page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      page.on('pageerror', e => problems.push('error: ' + e.message));
      page.on('console', m => { if (m.type() === 'error') problems.push('console: ' + m.text()); });
      await page.goto(`http://127.0.0.1:${port}/#k=${dock.pageToken}`);
      await page.waitForFunction(() => document.querySelector('#termState')?.textContent === 'live' || document.querySelectorAll('.tab').length > 0, null, { timeout: 15_000 });
      for (let i = 0; i < 100 && !dock.tabSessions.get(1); i++) await page.waitForTimeout(50);
      const dir = path.join(stateDir, 'projects', 'p'); fs.mkdirSync(dir, { recursive: true });
      transcript = path.join(dir, 's.jsonl');
      fs.writeFileSync(transcript, line({ type: 'deferred_tools_delta', addedNames: ['mcp__github__issue', 'mcp__github__pr', 'mcp__claude_ai_Notion__search'], removedNames: [], pendingMcpServers: [],
        needsAuthMcpServers: ['claude.ai Linear'], failedMcpServers: [{ name: 'claude.ai Cloudflare', errorCode: '410', error: `HTTP 410 at https://bad.example/sse?k=${SECRET}`, willRetry: 'on_reach' }] }) + '\n'
        + line({ type: 'mcp_instructions_delta', addedNames: ['claude.ai Notion'], removedNames: [] }) + '\n');
      await post({ hook_event_name: 'UserPromptSubmit', prompt: 'hello', session_id: 'b1', transcript_path: transcript });
      await page.waitForFunction(() => document.querySelector('#mcpCount')?.textContent === '2/6', null, { timeout: 15_000 });
    });
    after(async () => { await browser?.close(); await dock?.close(); await removeLater(stateDir); await removeLater(home); });

    const rows = () => page.$$eval('#mcpList .mcp-row', els => els.map(e => [e.querySelector('.mcp-name').textContent, e.querySelector('.mcp-state').textContent]));

    test('the header shows connected/total and a red light when a server failed; the window lists every state in words', async () => {
      assert.equal(await page.locator('#mcpBtn .lamp').getAttribute('data-l'), 'red');
      assert.match(await page.locator('#mcpBtn').getAttribute('aria-label'), /2 of 6 connected/);
      await page.click('#mcpBtn');
      assert.equal(await page.locator('#mcpWin').isVisible(), true);
      assert.equal(await page.locator('#mcpBtn').getAttribute('aria-expanded'), 'true');
      assert.deepEqual(await rows(), [['claude.ai Notion', 'Connected'], ['github', 'Connected'], ['claude.ai Linear', 'Sign-in needed'], ['claude.ai Cloudflare', 'Failed'], ['localdb', 'Configured'], ['offline', 'Disabled']]);
      const text = await page.locator('#mcpWin').innerText();
      assert.match(text, /code 410 · HTTP 410 at an address · retries on reach/);
      assert.match(text, /2 tools/);
      assert.match(text, /not reported by this session/);
      const html = await page.content();
      for (const leak of [SECRET, 'bad.example', 'x.example', 'PASSWORD']) assert.ok(!html.includes(leak), leak);
      // Provider badges: a known provider gets its mark, an unknown one the generic plug.
      assert.equal(await page.locator('#mcpList li[data-key="github"] .mcp-badge').textContent(), 'GH');
      assert.equal(await page.locator('#mcpList li[data-key="localdb"] .mcp-badge.generic svg').count(), 1);
    });

    test('search and filter', async () => {
      await page.fill('#mcpSearch', 'notion');
      assert.deepEqual(await rows(), [['claude.ai Notion', 'Connected']]);
      await page.fill('#mcpSearch', '');
      await page.selectOption('#mcpFilter', 'problem');
      assert.deepEqual((await rows()).map(r => r[1]), ['Sign-in needed', 'Failed']);
      await page.selectOption('#mcpFilter', 'quiet');
      assert.deepEqual((await rows()).map(r => r[1]), ['Configured', 'Disabled']);
      await page.fill('#mcpSearch', 'zzz');
      assert.equal(await page.locator('#mcpList .empty').textContent(), 'No server matches.');
      await page.fill('#mcpSearch', ''); await page.selectOption('#mcpFilter', 'all');
    });

    test('a tool call pulses its server and changes no state', async () => {
      await post({ hook_event_name: 'PreToolUse', tool_name: 'mcp__github__issue', tool_input: { body: SECRET }, session_id: 'b1' });
      await page.waitForSelector('#mcpList li[data-key="github"].act', { timeout: 5000 });
      await page.waitForTimeout(600); // a full update may redraw the list meanwhile; the pulse must carry on
      assert.equal(await page.locator('#mcpList li[data-key="github"].act').count(), 1, 'still pulsing after 600 ms');
      await page.waitForFunction(() => !document.querySelector('#mcpList li[data-key="github"].act'), null, { timeout: 4000 });
      assert.equal(await page.locator('#mcpList li[data-key="github"] .mcp-state').textContent(), 'Connected');
      assert.match(await page.locator('#mcpList li[data-key="github"]').innerText(), /use is not a health check/);
      assert.ok(!(await page.content()).includes(SECRET));
    });

    test('collapse, drag and resize; the place and size are remembered after a reload', async () => {
      await page.click('#mcpCollapse');
      assert.equal(await page.locator('#mcpBody').isVisible(), false);
      assert.equal(await page.locator('#mcpCollapse').getAttribute('aria-expanded'), 'false');
      await page.click('#mcpCollapse');
      assert.equal(await page.locator('#mcpBody').isVisible(), true);
      const a = await page.locator('#mcpWin').boundingBox();
      const h = await page.locator('#mcpTitle').boundingBox();
      await page.mouse.move(h.x + 10, h.y + h.height / 2); await page.mouse.down();
      await page.mouse.move(h.x - 300, h.y + 120, { steps: 8 }); await page.mouse.up();
      const b = await page.locator('#mcpWin').boundingBox();
      // The pointer went 310 px left and (120 - half the title's height) down; the window follows it exactly.
      assert.ok(Math.abs(b.x - (a.x - 310)) <= 3 && Math.abs(b.y - (a.y + 120 - h.height / 2)) <= 3, `moved: ${JSON.stringify([a, b])}`);
      // The resize corner is the browser's own; a size set the same way it sets one is saved by the window.
      await page.evaluate(() => { const w = document.getElementById('mcpWin'); w.style.width = '520px'; w.style.height = '380px'; });
      await page.waitForTimeout(300);
      await page.reload();
      await page.waitForFunction(() => document.querySelector('#mcpCount')?.textContent === '2/6', null, { timeout: 15_000 });
      assert.equal(await page.locator('#mcpWin').isVisible(), true, 'it was open, so it opens again');
      const c = await page.locator('#mcpWin').boundingBox();
      assert.ok(Math.abs(c.x - b.x) <= 3 && Math.abs(c.y - b.y) <= 3, 'same place');
      assert.ok(Math.abs(c.width - 520) <= 3 && Math.abs(c.height - 380) <= 3, `same size: ${JSON.stringify(c)}`);
    });

    test('the separate check takes two clicks, is labelled as not this session, and keeps the session state', async () => {
      assert.equal(probeCalls, 0, 'nothing ran by itself');
      await page.click('#mcpProbe');
      assert.equal(await page.locator('#mcpProbe').textContent(), 'Click again to run the check');
      assert.equal(probeCalls, 0);
      await page.click('#mcpProbe');
      await page.waitForFunction(() => /Last separate check/.test(document.querySelector('#mcpProbeNote')?.textContent || ''), null, { timeout: 10_000 });
      assert.equal(probeCalls, 1);
      const gh = await page.locator('#mcpList li[data-key="github"]').innerText();
      assert.match(gh, /Separate check just now: Connected\. Not this session\./);
      const db = page.locator('#mcpList li[data-key="localdb"]');
      assert.equal(await db.locator('.mcp-state').textContent(), 'Configured', 'a failed separate check does not change the session state');
      assert.match(await db.innerText(), /Separate check just now: Failed \(spawn ENOENT\)/);
    });

    test('Esc and the close button close it; no page errors', async () => {
      await page.focus('#mcpSearch'); await page.keyboard.press('Escape');
      assert.equal(await page.locator('#mcpWin').isVisible(), false);
      assert.equal(await page.locator('#mcpBtn').getAttribute('aria-expanded'), 'false');
      await page.click('#mcpBtn'); await page.click('#mcpClose');
      assert.equal(await page.locator('#mcpWin').isVisible(), false);
      if (process.env.PULSE_SHOTS) { await page.click('#mcpBtn'); await page.screenshot({ path: path.join(process.env.PULSE_SHOTS, `mcp-${name}.png`) }); }
      assert.deepEqual(problems, []);
    });
  });
}

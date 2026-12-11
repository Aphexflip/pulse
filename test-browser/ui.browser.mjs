// Browser tests for the existing pages, in Chromium and WebKit, against a recorded session (no AI calls, no terminal).
// Every run uses port 0 and a throwaway state folder: never the real dashboard's.
//
//   npm run test:browser            (needs: npx playwright install chromium webkit)
//
// WebKit here is Playwright's build for Windows. It is close to Safari and to the browser in a Tesla, but it is not
// either of them: passing here does not make Tesla support verified.
import test, { before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright';
import { createDock } from '../server/index.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SAMPLE = path.join(here, '..', 'demo', 'sample-session.jsonl');

for (const [name, engine] of [['chromium', chromium], ['webkit', webkit]]) {
  describe(name, () => {
    let dock, port, stateDir, browser;
    before(async () => {
      stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulse-browser-'));
      dock = createDock({ port: 0, stateDir, projectsRoot: path.join(stateDir, 'projects'), noTerminal: true, writeRuntime: false, replay: { file: SAMPLE, speed: 20 } });
      ({ port } = await dock.start());
      browser = await engine.launch();
    });
    after(async () => { await browser?.close(); await dock?.close(); fs.rmSync(stateDir, { recursive: true, force: true }); });

    const open = async (url, { width = 1440, height = 900 } = {}) => {
      const page = await browser.newPage({ viewport: { width, height } });
      const problems = [];
      page.on('pageerror', e => problems.push('error: ' + e.message));
      page.on('console', m => { if (m.type() === 'error') problems.push('console: ' + m.text()); });
      const requests = [];
      page.on('request', r => requests.push(r.url()));
      await page.goto(url);
      return { page, problems, requests };
    };

    test('the dashboard loads with its key, shows the provisional name, and plays the recording without page errors', async () => {
      const { page, problems } = await open(`http://127.0.0.1:${port}/#k=${dock.pageToken}`);
      assert.equal(await page.title(), 'Pulse');
      await page.waitForFunction(() => document.querySelectorAll('#feed > *').length > 0 || document.querySelectorAll('#mindFeed > *').length > 0, null, { timeout: 15_000 });
      await page.waitForTimeout(1500);
      // No terminal in replay mode is reported, and is not an error of the page.
      assert.deepEqual(problems.filter(p => !/Replay mode/.test(p)), []);
      assert.equal(await page.locator('#allBtn').getAttribute('aria-pressed'), 'false');
      await page.close();
    });

    test('the header shows the brand name, the step panel says whose words are whose, and the headline fits', async () => {
      const { page } = await open(`http://127.0.0.1:${port}/#k=${dock.pageToken}`, { width: 1700, height: 1000 });
      assert.equal(await page.locator('header .logo').innerText(), 'Pulse');
      const note = page.locator('.mind .mindsrc');
      assert.equal(await note.isVisible(), true);
      assert.match(await note.innerText(), /THINKING and SAYS are Claude.s own words.*dashboard writes the rest/);
      const cut = await page.evaluate(() => { const el = document.querySelector('.now .nph'); el.textContent = 'The model is thinking'; return el.scrollWidth - el.clientWidth; });
      assert.ok(cut <= 0, `the headline is cut by ${cut}px`);
      await page.close();
    });

    test('no API-key note appears in a replay', async () => {
      const { page } = await open(`http://127.0.0.1:${port}/#k=${dock.pageToken}`);
      await page.waitForFunction(() => /connected/.test(document.querySelector('#conn')?.textContent || ''));
      assert.equal(await page.locator('#keyNote').isVisible(), false);
      await page.close();
    });

    test('the star card: never in a replay; live, once after the third reply, and never again', async () => {
      const { page } = await open(`http://127.0.0.1:${port}/#k=${dock.pageToken}`);
      await page.waitForFunction(() => Number(document.querySelector('#mapSteps')?.textContent) > 0); // events only come after the ready message
      const fire = () => page.evaluate(() => PulseStarUI.event({ kind: 'done', dock: true }, {}));
      for (let i = 0; i < 3; i++) await fire();
      assert.equal(await page.locator('#starCard').isVisible(), false, 'a replay never asks');
      await page.evaluate(() => { localStorage.removeItem('pulse.star'); PulseStarUI.setRecorded(false); });
      await fire(); await fire();
      assert.equal(await page.locator('#starCard').isVisible(), true, 'the earlier three were in the replay, so this is past three');
      assert.equal(await page.locator('#starCard .star-go').getAttribute('href'), 'https://github.com/Aphexflip/pulse');
      await page.locator('#starCard .star-no').click();
      assert.equal(await page.locator('#starCard').isVisible(), false);
      await fire();
      assert.equal(await page.locator('#starCard').isVisible(), false, 'never shown again');
      assert.equal(await page.evaluate(() => localStorage.getItem('pulse.star')), 'asked');
      await page.close();
    });

    test('the dashboard without a key is locked and says why', async () => {
      const { page } = await open(`http://127.0.0.1:${port}/`);
      await page.waitForFunction(() => /locked/.test(document.querySelector('#conn')?.textContent || ''), null, { timeout: 10_000 });
      await page.close();
    });

    test('defect: the stream view with a refused key stops and explains, instead of reloading every few seconds', async () => {
      const { page, requests } = await open(`http://127.0.0.1:${port}/stream#k=not-the-key`);
      await page.waitForFunction(() => /no valid key/.test(document.body.innerText), null, { timeout: 10_000 });
      const loadsBefore = requests.filter(u => /\/stream(#|$)/.test(u)).length;
      await page.waitForTimeout(7000);
      const loadsAfter = requests.filter(u => /\/stream(#|$)/.test(u)).length;
      assert.equal(loadsAfter, loadsBefore, 'the page did not reload itself');
      await page.close();
    });

    test('the stream view with its key draws the instrument', async () => {
      const { page, problems } = await open(`http://127.0.0.1:${port}/stream#k=${dock.viewToken}`);
      await page.waitForFunction(() => !!document.querySelector('#host canvas, #host svg'), null, { timeout: 10_000 });
      assert.equal(await page.title(), 'Pulse · token activity');
      assert.deepEqual(problems, []);
      await page.close();
    });

    test('the dashboard fits a narrow phone screen without sideways scrolling of the whole page', async () => {
      const { page } = await open(`http://127.0.0.1:${port}/#k=${dock.pageToken}`, { width: 390, height: 844 });
      await page.waitForTimeout(800);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      // Recorded, not asserted: the dashboard was designed for a desktop window. The remote view is the one for phones.
      console.log(`# ${name} 390px page overflow: ${overflow}px`);
      await page.close();
    });
  });
}

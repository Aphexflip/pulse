import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../web/spark-model.js';

const { routes, path, jag } = globalThis.ClaudeGlassSpark;
const go = (kind, extra = {}) => routes({ kind, phase: 'start', ...extra }).map(r => `${r.from}>${r.to}:${r.color}`);

test('each real event sends a pulse between the tiles it relates to', () => {
  assert.deepEqual(go('prompt'), ['map>banner:gold']);
  assert.deepEqual(go('read'), ['map>files:blue']);
  assert.deepEqual(go('search'), ['map>files:blue']);
  assert.deepEqual(go('edit'), ['map>files:gold']);
  assert.deepEqual(go('shell'), ['map>commands:crimson']);
  assert.deepEqual(go('web'), ['map>log:blue']);
  assert.deepEqual(go('notify'), ['map>banner:amber']);
  assert.deepEqual(go('done', { phase: 'end' }), ['map>receipt:green']);
});

test('results travel back: a finished edit reaches The change, a command returns green or red', () => {
  assert.deepEqual(go('edit', { phase: 'end' }), ['files>change:gold']);
  assert.deepEqual(go('shell', { phase: 'end' }), ['commands>map:green']);
  assert.deepEqual(go('shell', { phase: 'end', failed: true }), ['commands>map:red']);
  assert.deepEqual(go('edit', { phase: 'end', failed: true }), ['files>map:red']);
});

test('nothing happens for events with no related tile, or for junk', () => {
  assert.deepEqual(go('session'), []);
  assert.deepEqual(go('read', { phase: 'end' }), []);
  assert.deepEqual(go('shell', { phase: 'end', interrupted: true }), []);
  assert.deepEqual(routes(null), []);
});

const box = (left, top, right, bottom) => ({ left, top, right, bottom });
const gutters = { left: 307, right: 1067, top: 204 };
const terminal = box(312, 209, 1062, 502);
const tiles = {
  map: { col: 'mid', rect: box(312, 512, 1062, 758) },
  banner: { col: 'top', rect: box(312, 51, 652, 199) },
  files: { col: 'right', rect: box(1072, 316, 1354, 469) },
  change: { col: 'right', rect: box(1072, 479, 1354, 587) },
  log: { col: 'left', rect: box(12, 386, 302, 758) },
};

// Walks every straight leg and reports whether any point is strictly inside the box.
function crosses(points, b) {
  for (let i = 1; i < points.length; i++) {
    const [a, c] = [points[i - 1], points[i]];
    for (let t = 0; t <= 1; t += 0.01) {
      const x = a[0] + (c[0] - a[0]) * t, y = a[1] + (c[1] - a[1]) * t;
      if (x > b.left && x < b.right && y > b.top && y < b.bottom) return true;
    }
  }
  return false;
}

test('a pulse runs through the gaps between tiles and never across the terminal', () => {
  for (const [a, b] of [['map', 'files'], ['files', 'map'], ['files', 'change'], ['map', 'log'], ['log', 'map'], ['map', 'banner'], ['banner', 'map']]) {
    const p = path(tiles[a], tiles[b], gutters);
    assert.ok(p.length >= 3, `${a}>${b}`);
    assert.equal(crosses(p, terminal), false, `${a}>${b} crosses the terminal`);
    for (const other of Object.keys(tiles)) assert.equal(crosses(p, tiles[other].rect), false, `${a}>${b} crosses ${other}`);
  }
});

test('the lightning wobble stays inside the gap and keeps both ends exact', () => {
  const line = path(tiles.map, tiles.files, gutters);
  const wobbly = jag(line, 3, () => 1);
  assert.deepEqual(wobbly[0], line[0]);
  assert.deepEqual(wobbly.at(-1), line.at(-1));
  assert.ok(wobbly.length > line.length);
  assert.equal(crosses(wobbly, terminal), false);
});

const { energy, glows, edgePoint, nextIntensity, INTENSITY } = globalThis.ClaudeGlassSpark;
const brief = list => list.map(e => `${e.tile}:${e.color}:${e.level.toFixed(2)}`);

test('with nothing happening, no tile has any activity energy', () => {
  for (const phase of [null, 'idle', 'done']) assert.deepEqual(energy(phase, [], 1000), []);
});

test('what is happening now gets the strongest charge, and related tiles a weaker one', () => {
  assert.deepEqual(brief(energy('running', [], 0)), ['commands:crimson:1.00', 'map:crimson:0.55']);
  assert.deepEqual(brief(energy('reading', [], 0)), ['files:blue:1.00', 'map:blue:0.55']);
  assert.deepEqual(brief(energy('thinking', [], 0)), ['map:purple:1.00', 'banner:purple:0.55']);
  assert.deepEqual(brief(energy('waiting', [], 0)), ['banner:amber:1.00', 'map:amber:0.55']);
});

test('the charge lasts as long as the step does, however long that is', () => {
  assert.equal(energy('running', [], 3_600_000)[0].level, 1);
});

test('a finished event glows briefly, fades, and goes out', () => {
  const g = glows({ kind: 'done', phase: 'end' }, 1000);
  assert.deepEqual(brief(energy('done', g, 1000)), ['receipt:green:1.00']);
  assert.ok(energy('done', g, 2500)[0].level < 0.6);
  assert.deepEqual(energy('done', g, 4000), []);
});

test('after-glow stays weaker than live work, except a failure, which stays noticeable', () => {
  const ok = glows({ kind: 'edit', phase: 'end' }, 0);
  assert.equal(energy('running', ok, 0).find(e => e.tile === 'change').level, 0.55);
  const bad = glows({ kind: 'shell', phase: 'end', failed: true }, 0);
  const red = energy('thinking', bad, 0).find(e => e.tile === 'commands');
  assert.equal(red.color, 'red');
  assert.equal(red.level, 0.8);
});

test('currents start and end on the edge of a map node, not across its label', () => {
  assert.deepEqual(edgePoint({ x: 270, y: 135 }, { x: 500, y: 135 }, 120, 62), [330, 135]);
  assert.deepEqual(edgePoint({ x: 270, y: 135 }, { x: 270, y: 40 }, 120, 62), [270, 104]);
});

test('intensity cycles through four settings and Normal is the fallback', () => {
  assert.equal(nextIntensity('off'), 'subtle');
  assert.equal(nextIntensity('subtle'), 'normal');
  assert.equal(nextIntensity('normal'), 'intense');
  assert.equal(nextIntensity('intense'), 'off');
  assert.equal(nextIntensity(null), 'normal');
  assert.equal(INTENSITY.off, 0);
  assert.ok(INTENSITY.subtle < INTENSITY.normal && INTENSITY.normal < INTENSITY.intense);
});

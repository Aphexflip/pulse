// Pure rules for the pulses between tiles: which real event connects which tiles, and the way there. No DOM here.
(function () {
  'use strict';
  const r = (from, to, color) => [{ from, to, color }];

  // The tile where each kind of step shows up. Colours match the Flow Map's.
  const START = {
    read: ['files', 'blue'], search: ['files', 'blue'], edit: ['files', 'gold'], write: ['files', 'gold'],
    shell: ['commands', 'crimson'], web: ['log', 'blue'], agent: ['log', 'gold'], tool: ['log', 'blue'],
  };

  function routes(ev) {
    if (!ev || ev.interrupted) return [];
    if (ev.kind === 'prompt') return r('map', 'banner', 'gold');
    if (ev.kind === 'notify') return r('map', 'banner', 'amber');
    if (ev.kind === 'done') return r('map', 'receipt', 'green');
    const work = START[ev.kind];
    if (!work) return [];
    if (ev.phase === 'start') return r('map', work[0], work[1]);
    if (ev.failed) return r(work[0], 'map', 'red');
    if (ev.kind === 'edit' || ev.kind === 'write') return r('files', 'change', 'gold');
    if (ev.kind === 'shell') return r('commands', 'map', 'green');
    return [];
  }

  const midY = t => (t.rect.top + t.rect.bottom) / 2;
  const entryY = t => Math.min(t.rect.top + 18, midY(t)); // level with the tile's heading

  // a, b are {col: 'left'|'right'|'mid'|'top', rect}. `g` holds the centre of each gap: left, right (x) and top (y).
  // Returns corner points that stay inside the gaps, so nothing is drawn over the terminal or any text.
  function path(a, b, g) {
    if (a.col === 'mid' && b.col === 'top') return path(b, a, g).reverse();
    const side = a.col === 'left' || a.col === 'right' ? a.col : b.col === 'left' || b.col === 'right' ? b.col : 'left';
    const x = g[side];
    const edge = t => (t.col === 'left' ? t.rect.right : t.col === 'right' ? t.rect.left : side === 'left' ? t.rect.left : t.rect.right);
    if (a.col === 'top') {
      const cx = (a.rect.left + a.rect.right) / 2, y = entryY(b);
      return [[cx, a.rect.bottom], [cx, g.top], [x, g.top], [x, y], [edge(b), y]];
    }
    const ay = entryY(a), by = entryY(b);
    return [[edge(a), ay], [x, ay], [x, by], [edge(b), by]];
  }

  /** Breaks each leg into short pieces nudged sideways by up to `size` pixels. The ends and corners stay put. */
  function jag(points, size, random = Math.random) {
    const out = [points[0]];
    for (let i = 1; i < points.length; i++) {
      const [x0, y0] = points[i - 1], [x1, y1] = points[i];
      const len = Math.hypot(x1 - x0, y1 - y0), n = Math.floor(len / 14);
      for (let k = 1; k < n; k++) {
        const t = k / n, off = size * (k % 2 ? 1 : -1) * (0.4 + 0.6 * random());
        out.push([x0 + (x1 - x0) * t - ((y1 - y0) / len) * off, y0 + (y1 - y0) * t + ((x1 - x0) / len) * off]);
      }
      out.push(points[i]);
    }
    return out;
  }

  // ---- how much charge each tile has ----
  // What is happening right now (the phase) holds its charge for as long as it really lasts.
  const HELD = {
    thinking: ['map', 'purple', 'banner'], reading: ['files', 'blue'], searching: ['files', 'blue'], editing: ['files', 'gold'],
    running: ['commands', 'crimson'], web: ['log', 'blue'], helper: ['log', 'gold'], tool: ['log', 'blue'], waiting: ['banner', 'amber'],
  };
  const FADE_MS = 2600, SECOND = 0.55, FAILURE = 0.8;

  /** The after-glow one real event leaves: on the tile its pulse reaches, and on both ends of a failure. */
  function glows(ev, now) {
    return routes(ev).flatMap(x => (x.color === 'red' ? [x.from, x.to] : [x.to]).map(tile => ({ tile, color: x.color, at: now })));
  }

  /** [{tile, color, level 0..1}], strongest first. Empty means nothing is happening. */
  function energy(phase, after, now) {
    const out = new Map();
    const held = HELD[phase];
    if (held) {
      const [tile, color, other = 'map'] = held;
      out.set(tile, { tile, color, level: 1 });
      out.set(other, { tile: other, color, level: SECOND });
    }
    // Newest last, so a newer event takes over a tile at equal or greater strength.
    for (const g of after || []) {
      const left = 1 - (now - g.at) / FADE_MS;
      if (left <= 0) continue;
      const failed = g.color === 'red';
      const level = Math.min(1, left) * (failed ? (held ? FAILURE : 1) : held ? SECOND : 1);
      const old = out.get(g.tile);
      if (!old || level >= old.level || failed) out.set(g.tile, { tile: g.tile, color: g.color, level });
    }
    return [...out.values()].sort((a, b) => b.level - a.level);
  }

  /** Where the line from a node's centre `a` towards `b` leaves a w by h box. */
  function edgePoint(a, b, w, h) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const k = Math.min(dx ? w / 2 / Math.abs(dx) : Infinity, dy ? h / 2 / Math.abs(dy) : Infinity, 1);
    return [a.x + dx * k, a.y + dy * k];
  }

  // Normal is tuned to be clearly alive without competing with the text. Intense is for streaming and demos.
  const INTENSITY = { off: 0, subtle: 0.55, normal: 1, intense: 1.7 };
  const ORDER = Object.keys(INTENSITY);
  const nextIntensity = now => (ORDER.includes(now) ? ORDER[(ORDER.indexOf(now) + 1) % ORDER.length] : 'normal');

  globalThis.ClaudeGlassSpark = { routes, path, jag, energy, glows, edgePoint, nextIntensity, INTENSITY };
})();

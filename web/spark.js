// Draws the electrical system on one canvas over the page. It is decoration only and never takes clicks.
// Two kinds of electricity, which must never look alike:
//   ambient: dim, slow, muted violet. Always there. It means nothing.
//   activity: bright, fast, coloured. Only ever drawn because of a real phase or event (rules in spark-model.js).
(function () {
  'use strict';
  const S = globalThis.ClaudeGlassSpark;
  const COLORS = { ...globalThis.ClaudeGlassMap.COLORS, amber: '#ffb020', purple: '#b48cff' };
  const AMBIENT = '#8e72dc';
  const FRAME_MS = 33, MEASURE_MS = 250, TRAVEL_MS = 1100, BURST_MS = 1400, MAX_PULSES = 4, REPEAT_MS = 350;
  const RADIUS = 14, STORE = 'claude-glass.electricity';
  const TILES = {
    banner: ['top', '#nowBanner'], meter: ['top', '#meterHost'], term: ['mid', '#termBox'], map: ['mid', '#drawer'],
    summary: ['left', '#summary'], mind: ['left', '.rail.left .card.mind'], log: ['left', '.rail.left .card.grow'],
    usage: ['right', '.card.usage'], receipt: ['right', '#receipt'], coach: ['right', '.card.coach'],
    files: ['right', '#files'], change: ['right', '#diff'], commands: ['right', '#cmds'], connections: ['right', '.card.connections'],
  };

  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const recent = new Map();
  let stored = null;
  try { stored = localStorage.getItem(STORE); } catch { /* private mode */ }
  let level = stored in S.INTENSITY ? stored : 'normal';
  let canvas = null, ctx = null, tiles = new Map(), gaps = null, measuredAt = -MEASURE_MS;
  let phase = null, after = [], pulses = [], bursts = [], sent = 0, timer = 0, frames = 0, drawMs = 0;

  // ---- geometry ----
  // A line with the distance travelled at each point, so a current can be placed anywhere along it.
  function track(points, closed) {
    const pts = closed ? [...points, points[0]] : points, at = [0];
    for (let i = 1; i < pts.length; i++) at.push(at[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    return { pts, at, length: at[at.length - 1], closed };
  }

  function pointAt(t, d) {
    const x = t.closed ? ((d % t.length) + t.length) % t.length : Math.max(0, Math.min(t.length, d));
    let lo = 0, hi = t.at.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (t.at[mid] <= x) lo = mid; else hi = mid; }
    const span = t.at[hi] - t.at[lo] || 1, k = (x - t.at[lo]) / span;
    const [ax, ay] = t.pts[lo], [bx, by] = t.pts[hi];
    return [ax + (bx - ax) * k, ay + (by - ay) * k, -(by - ay) / span, (bx - ax) / span]; // position and sideways direction
  }

  function border(r) {
    const x0 = r.left + 1, y0 = r.top + 1, x1 = r.right - 1, y1 = r.bottom - 1, c = Math.min(RADIUS, (x1 - x0) / 2, (y1 - y0) / 2);
    const pts = [];
    const corner = (cx, cy, from) => { for (let i = 0; i <= 4; i++) { const a = from + (i / 4) * (Math.PI / 2); pts.push([cx + c * Math.cos(a), cy + c * Math.sin(a)]); } };
    corner(x1 - c, y0 + c, -Math.PI / 2); corner(x1 - c, y1 - c, 0); corner(x0 + c, y1 - c, Math.PI / 2); corner(x0 + c, y0 + c, Math.PI);
    return track(pts, true);
  }

  // ---- where things are, re-read a few times a second ----
  function measure(now) {
    if (now - measuredAt < MEASURE_MS) return;
    measuredAt = now;
    const rails = {};
    for (const side of ['left', 'right']) rails[side] = document.querySelector('.rail.' + side).getBoundingClientRect();
    tiles = new Map();
    for (const [name, [col, selector]] of Object.entries(TILES)) {
      const found = document.querySelector(selector);
      const node = found && (name === 'meter' ? found.querySelector('.meter') : found.closest('.card, .drawer, .now, .term'));
      if (!node) continue;
      const rect = node.getBoundingClientRect();
      const clip = rails[col] || null; // side cards can be scrolled partly out of their column
      const top = clip ? Math.max(rect.top, clip.top) : rect.top, bottom = clip ? Math.min(rect.bottom, clip.bottom) : rect.bottom;
      if (!rect.width || bottom - top < 24 || top > innerHeight - 12 || bottom < 12) continue;
      const head = node.querySelector(':scope > h2, :scope > .dhead');
      tiles.set(name, { col, rect, node, clip, path: border(rect), head: head ? head.getBoundingClientRect() : null });
    }
    const box = s => document.querySelector(s).getBoundingClientRect();
    const mid = box('.center'), deck = box('.topdeck'), left = rails.left, right = rails.right;
    gaps = { left: (left.right + mid.left) / 2, right: (mid.right + right.left) / 2, top: (deck.bottom + mid.top) / 2 };
    const run = (a, b) => track(S.jag([a, b], 0.1, () => 0), false);
    gaps.lines = [
      run([gaps.left, mid.bottom], [gaps.left, mid.top]),
      run([gaps.right, mid.top], [gaps.right, mid.bottom]),
      run([mid.left, gaps.top], [mid.right, gaps.top]),
    ];
  }

  // ---- drawing ----
  // A steady pseudo-random wobble. It changes about a dozen times a second: it crackles without flashing.
  const noise = (a, b) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return (v - Math.floor(v)) * 2 - 1; };

  function current(t, from, length, { color, alpha, wobble, width, seed, tick }) {
    if (alpha <= 0.01 || length <= 2) return;
    const step = 7, n = Math.max(2, Math.ceil(length / step)), pts = [];
    for (let i = 0; i <= n; i++) {
      const d = from + (length * i) / n;
      if (!t.closed && (d < 0 || d > t.length)) continue;
      const [x, y, nx, ny] = pointAt(t, d);
      const off = wobble * noise(seed + i, tick) * Math.sin((Math.PI * i) / n); // both ends sit on the line
      pts.push([x + nx * off, y + ny * off]);
    }
    if (pts.length < 2) return;
    ctx.strokeStyle = color;
    // The head is brighter than the tail, so the direction of travel can be seen.
    for (let part = 0; part < 3; part++) {
      const a = Math.floor((part * (pts.length - 1)) / 3), b = Math.floor(((part + 1) * (pts.length - 1)) / 3);
      if (b <= a) continue;
      ctx.beginPath(); ctx.moveTo(pts[a][0], pts[a][1]);
      for (let i = a + 1; i <= b; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      const fade = alpha * (0.35 + 0.325 * part);
      ctx.globalAlpha = Math.min(1, fade * 0.28); ctx.lineWidth = width * 4.2; ctx.stroke();
      ctx.globalAlpha = Math.min(1, fade); ctx.lineWidth = width; ctx.stroke();
    }
  }

  function clipped(tile, draw) {
    if (!tile.clip) return draw();
    ctx.save(); ctx.beginPath(); ctx.rect(tile.clip.left - 5, tile.clip.top - 2, tile.clip.width + 10, tile.clip.height + 4); ctx.clip();
    draw(); ctx.restore();
  }

  function ambient(sec, tick, power) {
    let seed = 1;
    for (const tile of tiles.values()) {
      const t = tile.path;
      clipped(tile, () => {
        for (let k = 0; k < 3; k++) {
          current(t, sec * 13 + (k * t.length) / 3 + seed * 137, 120, { color: AMBIENT, alpha: 0.55 * power, wobble: 2, width: 1.2, seed: seed * 9 + k, tick: Math.floor(tick / 2) });
        }
      });
      seed++;
    }
    gaps.lines.forEach((t, i) => current(t, ((sec * 17 + i * 190) % (t.length + 120)) - 60, 110, { color: AMBIENT, alpha: 0.55 * power, wobble: 2.8, width: 1.2, seed: 500 + i, tick: Math.floor(tick / 2) }));
  }

  function charge(e, tile, sec, tick, power) {
    const t = tile.path, strong = e.level, color = COLORS[e.color] || COLORS.gold;
    const arcs = 1 + Math.round(3 * strong), long = 70 + 110 * strong, speed = 45 + 65 * strong;
    clipped(tile, () => {
      // A faint thread right round the tile, then the moving currents on top of it.
      current(t, 0, t.length, { color, alpha: 0.34 * strong * power, wobble: 1.4, width: 1.2, seed: 7, tick });
      for (let k = 0; k < arcs; k++) {
        current(t, sec * speed + (k * t.length) / arcs, long, { color, alpha: (0.4 + 0.6 * strong) * power, wobble: (2 + 2.6 * strong) * Math.min(1.3, power), width: 1.2 + strong, seed: 40 + k * 31, tick });
        // On the busiest tiles a short fork flickers off the head of each current.
        if (strong > 0.7) current(t, sec * speed + (k * t.length) / arcs + long * 0.55, long * 0.4, { color, alpha: 0.45 * strong * power, wobble: 5.5 * Math.min(1.3, power), width: 0.8, seed: 700 + k * 17, tick: tick + k });
      }
      // Along the heading: just under its text, never through it.
      if (tile.head && strong > 0.7 && tile.col !== 'mid') {
        const y = tile.head.bottom + 3, line = track(S.jag([[tile.rect.left + 12, y], [tile.rect.right - 12, y]], 0.1, () => 0), false);
        current(line, ((sec * 72) % (line.length + 80)) - 60, 60, { color, alpha: 0.55 * strong * power, wobble: 0.9, width: 1, seed: 91, tick });
      }
    });
  }

  // The nearest point on a tile's border to where a pulse arrives.
  function nearest(t, [x, y]) {
    let best = 0, gap = Infinity;
    for (let d = 0; d < t.length; d += 6) { const [px, py] = pointAt(t, d); const g = Math.hypot(px - x, py - y); if (g < gap) { gap = g; best = d; } }
    return best;
  }

  function travel(now, tick, power) {
    pulses = pulses.filter(p => {
      const k = (now - p.start) / TRAVEL_MS;
      if (k < 0) return true;
      const long = Math.min(90, p.line.length * 0.45), head = k * (p.line.length + long);
      current(p.line, head - long, long, { color: p.color, alpha: 0.95 * power, wobble: 2.6, width: 1.7, seed: 200, tick });
      if (k < 1) return true;
      // It has arrived: the charge enters the tile and spreads both ways round its edge.
      bursts.push({ to: p.to, entry: p.line.pts[p.line.pts.length - 1], color: p.color, start: now });
      return false;
    });
    bursts = bursts.filter(b => {
      const k = (now - b.start) / BURST_MS, tile = tiles.get(b.to);
      if (k >= 1 || !tile) return false;
      const t = tile.path, from = nearest(t, b.entry), reach = (t.length / 2) * Math.sin((Math.PI / 2) * k), long = Math.min(120, t.length / 4);
      clipped(tile, () => {
        for (const way of [1, -1]) current(t, from + way * reach - (way > 0 ? long : 0), long, { color: b.color, alpha: (1 - k) * power, wobble: 2.4, width: 1.6, seed: 300 + way, tick });
      });
      return true;
    });
  }

  // Nothing is drawn in Focus mode, on a narrow stacked layout, when hidden or behind an expanded view.
  const quiet = () => document.hidden || innerWidth <= 900 || document.body.classList.contains('focus') || !!document.querySelector('.drawer.expanded, .meter.expanded');

  function size() {
    if (!canvas) {
      canvas = Object.assign(document.createElement('canvas'), { className: 'sparks' });
      canvas.setAttribute('aria-hidden', 'true');
      document.body.append(canvas);
      ctx = canvas.getContext('2d');
    }
    const dpr = Math.min(1.5, window.devicePixelRatio || 1), w = Math.round(innerWidth * dpr), h = Math.round(innerHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; measuredAt = -MEASURE_MS; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function draw(still = false) {
    size();
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    const power = S.INTENSITY[level];
    if (!power || quiet()) return;
    const started = performance.now(), now = Date.now();
    measure(started);
    after = after.filter(g => now - g.at < 3000);
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    const sec = still ? 0 : now / 1000, tick = still ? 0 : Math.floor(now / 160);
    if (!still) ambient(sec, tick, power);
    for (const e of S.energy(phase, after, now)) {
      const tile = tiles.get(e.tile) || (e.tile === 'receipt' ? tiles.get('banner') : null);
      if (!tile) continue;
      if (!still) charge(e, tile, sec, tick, power);
      // Reduced motion: an unmoving edge in the activity's colour.
      else clipped(tile, () => current(tile.path, 0, tile.path.length, { color: COLORS[e.color], alpha: 0.7 * e.level * power, wobble: 0, width: 1.5, seed: 1, tick: 0 }));
    }
    if (!still) travel(now, tick, power);
    ctx.globalAlpha = 1;
    frames++; drawMs += performance.now() - started;
  }

  // One slow timer, only while something should move. With reduced motion it redraws a still picture instead.
  function run() {
    clearTimeout(timer); timer = 0;
    if (!S.INTENSITY[level] || document.hidden) { if (ctx) ctx.clearRect(0, 0, innerWidth, innerHeight); return; }
    const still = calm.matches;
    draw(still);
    if (!still) timer = setTimeout(() => requestAnimationFrame(run), FRAME_MS);
    else if (after.length) timer = setTimeout(run, 600);
  }

  function pulse({ from, to, color }) {
    measure(performance.now());
    const target = tiles.has(to) ? to : to === 'receipt' ? 'banner' : null;
    const a = tiles.get(from), b = tiles.get(target);
    if (!a || !b) return;
    const key = from + '>' + target, now = performance.now();
    if (pulses.length >= MAX_PULSES || now - (recent.get(key) ?? -REPEAT_MS) < REPEAT_MS) return;
    recent.set(key, now); sent++;
    pulses.push({ line: track(S.jag(S.path(a, b, gaps), 1.5), false), to: target, color: COLORS[color] || COLORS.gold, start: Date.now() });
  }

  /** /clear: one burst from the activity meter out to every tile. */
  function surge() {
    if (calm.matches || !S.INTENSITY[level] || quiet()) return;
    measuredAt = -MEASURE_MS;
    measure(performance.now());
    const from = tiles.get('meter');
    if (!from) return;
    const start = Date.now(), { right, top, bottom } = from.rect;
    bursts.push({ to: 'meter', entry: [right, (top + bottom) / 2], color: 'gold', start });
    for (const [name, tile] of tiles) {
      if (name !== 'meter') pulses.push({ line: track(S.jag(S.path(from, tile, gaps), 5), false), to: name, color: 'gold', start });
    }
  }

  // Waits one frame, so a tile that this same event reveals or fills is measured after it has changed.
  function event(ev) {
    const list = S.routes(ev);
    if (!list.length) return;
    after.push(...S.glows(ev, Date.now()));
    requestAnimationFrame(() => {
      measuredAt = -MEASURE_MS;
      if (!calm.matches && S.INTENSITY[level] && !quiet()) list.forEach(pulse);
      if (calm.matches) run();
    });
  }

  /** The phase the NOW banner is showing: what is really happening right now. */
  function setPhase(p) {
    phase = p ? p.phase : null;
    if (calm.matches) run();
  }

  // ---- the intensity button ----
  const button = document.getElementById('electricBtn');
  function apply() {
    document.body.dataset.electric = level;
    if (button) button.lastElementChild.textContent = level[0].toUpperCase() + level.slice(1);
    run();
  }
  button?.addEventListener('click', () => {
    level = S.nextIntensity(level);
    try { localStorage.setItem(STORE, level); } catch { /* private mode */ }
    pulses = []; bursts = [];
    apply();
  });
  document.addEventListener('visibilitychange', run);
  calm.addEventListener?.('change', run);
  apply();

  globalThis.ClaudeGlassSparkUI = {
    event, setPhase, surge, count: () => sent, intensity: () => level,
    stats: () => ({ frames, averageDrawMs: frames ? +(drawMs / frames).toFixed(2) : 0 }),
  };
})();

// Draws the Flow Map on a canvas: a fixed layout (nothing to drag or zoom). It only shows what map.js tells it:
// every pulse, ring, label and count comes from a real event. The look is calm on purpose: straight hairlines,
// one travelling pulse per step, a soft ring when it lands. No lightning, sparks or screen shake.
// The orb that is working glows and grows, the rest dim. Labels never sit on a wire.
(function () {
  'use strict';
  const R = globalThis.ReactorModel;
  const FRAME_MS = 33, TRIP_MS = 1100, AFTER_MS = 900, TRAIL_MS = 2400, MAX_DOTS = 40;
  const GOLD = '#e8b84a', WIRE = '#8e72dc', INK = '#e9e3f2', MUTED = '#9a8fb0';
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const clip = (s, n) => (String(s).length > n ? String(s).slice(0, n - 1) + '…' : String(s));
  const ease = t => 1 - (1 - t) ** 3;

  function create(canvas, { electricity = () => 'normal' } = {}) {
    const c = canvas.getContext('2d');
    const nodes = {}, counts = R.counter(), trips = new Set(), trails = [], bursts = [], dots = [], states = new Map(), links = [];
    let held = null, beats = new Map(), box = { w: 0, h: 0 }, timer = 0, seed = 1;
    const grow = new Map(), landed = new Map(); // key -> last label that arrived there

    const lively = () => !calm.matches && electricity() !== 'off';
    const unit = () => Math.min(box.w / 900, box.h / 380);
    const at = n => ({ x: n.p[0] * box.w, y: n.p[1] * box.h });
    const rad = (key, n) => Math.max(8, n.r * unit() * (key === 'claude' ? 0.8 : 0.62) * (1 + 0.15 * (grow.get(key) || 0)));

    function addNode(key, n) { nodes[key] = { r: 34, dim: false, ...n }; }
    function removeNode(key) { delete nodes[key]; states.delete(key); grow.delete(key); }

    // a straight segment between two orbs, trimmed so it starts and ends at their edges
    function seg(ka, kb) {
      const a = at(nodes[ka]), b = at(nodes[kb]), dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
      const ra = rad(ka, nodes[ka]) + 4, rb = rad(kb, nodes[kb]) + 4;
      return { a: { x: a.x + (dx * ra) / len, y: a.y + (dy * ra) / len }, b: { x: b.x - (dx * rb) / len, y: b.y - (dy * rb) / len } };
    }
    const lerp = (s, t) => ({ x: s.a.x + (s.b.x - s.a.x) * t, y: s.a.y + (s.b.y - s.a.y) * t });
    function stroke(p, q, color, width, alpha) {
      c.globalAlpha = alpha; c.strokeStyle = color; c.lineWidth = width; c.lineCap = 'round';
      c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(q.x, q.y); c.stroke();
    }
    function dot(p, r, color, alpha, blur = 10) {
      c.globalAlpha = Math.max(0, alpha); c.fillStyle = color; c.shadowColor = color; c.shadowBlur = blur;
      c.beginPath(); c.arc(p.x, p.y, r, 0, 7); c.fill(); c.shadowBlur = 0;
    }
    function text(s, x, y, size, color, weight = 500, align = 'center') {
      c.globalAlpha = 1; c.fillStyle = color; c.font = `${weight} ${size}px "Space Grotesk","Segoe UI",sans-serif`;
      c.textAlign = align; c.textBaseline = 'middle'; c.fillText(s, x, y);
    }
    function circle(p, r, color, width, alpha) {
      c.globalAlpha = alpha; c.strokeStyle = color; c.lineWidth = width; c.beginPath(); c.arc(p.x, p.y, r, 0, 7); c.stroke();
    }

    function size() {
      const w = canvas.clientWidth, h = canvas.clientHeight, d = Math.min(2, devicePixelRatio || 1);
      if (!w || !h) return false;
      if (canvas.width !== Math.round(w * d) || canvas.height !== Math.round(h * d)) { canvas.width = Math.round(w * d); canvas.height = Math.round(h * d); }
      c.setTransform(d, 0, 0, d, 0, 0); box = { w, h };
      return true;
    }

    function draw() {
      if (document.hidden || !size()) return;
      const now = performance.now();
      for (const [list, life] of [[trails, TRAIL_MS], [bursts, AFTER_MS]]) while (list.length && now - list[0].at > life) list.shift();
      while (dots.length && now - dots[0].at > 1000) dots.shift();
      c.clearRect(0, 0, box.w, box.h);

      const live = [...trips].at(-1), active = !!(live || held), coreColor = live?.color || held?.color || GOLD;
      const working = new Set();
      for (const t of trips) if (!t.quiet) { working.add(t.from); working.add(t.to); }
      if (held) { working.add(held.from); working.add(held.to); }
      for (const k of [...beats.keys(), ...states.keys()]) working.add(k);
      for (const b of bursts) working.add(b.key);
      for (const key of Object.keys(nodes)) {
        const want = working.has(key) && key !== 'claude' ? 1 : 0, cur = grow.get(key) || 0;
        grow.set(key, cur + (want - cur) * 0.15);
      }
      const focused = working.size > 0;

      // resting wires: hairlines
      for (const [a, b] of links) if (nodes[a] && nodes[b]) { const s = seg(a, b); stroke(s.a, s.b, WIRE, 1, 0.16); }

      // a held connection: a brighter line with a slow pulse running along it
      if (held && nodes[held.from] && nodes[held.to]) {
        const s = seg(held.from, held.to);
        stroke(s.a, s.b, held.color, 1.5, 0.55);
        if (lively()) for (let i = 0; i < 2; i++) { const u = ((now / 1600) + i / 2) % 1; dot(lerp(s, u), 2.5, held.color, Math.sin(u * Math.PI)); }
      }
      // fading trace of the last few steps
      for (const t of trails) if (nodes[t.from] && nodes[t.to]) { const s = seg(t.from, t.to); stroke(s.a, s.b, t.color, 1.5, 0.45 * (1 - (now - t.at) / TRAIL_MS)); }
      // a step in flight: one bright head with a short tail
      for (const t of trips) {
        if (!nodes[t.from] || !nodes[t.to]) continue;
        const s = seg(t.from, t.to), k = ease(Math.min(1, (now - t.at) / TRIP_MS)), tail = Math.max(0, k - 0.22);
        c.shadowColor = t.color; c.shadowBlur = 8; stroke(lerp(s, tail), lerp(s, k), t.color, t.quiet ? 1.2 : 2.5, t.quiet ? 0.5 : 0.95); c.shadowBlur = 0;
        if (!t.quiet) dot(lerp(s, k), 3.5, '#fff', 1, 14);
      }
      // the model streaming tokens: small dots along the Anthropic line
      if (nodes.cloud && nodes.claude) { const s = seg('cloud', 'claude'); for (const d of dots) { const u = (now - d.at) / 1000; dot(lerp(s, u), 2, d.white ? '#fff' : '#b48cff', 0.85 * Math.sin(u * Math.PI), 6); } }
      // arrival: one soft ring, no particles
      for (const b of bursts) {
        const n = nodes[b.key]; if (!n) continue;
        const k = (now - b.at) / AFTER_MS; circle(at(n), rad(b.key, n) + 4 + ease(k) * 26 * unit(), b.color, 1.5, 0.7 * (1 - k));
      }

      // orbs
      for (const [key, n] of Object.entries(nodes)) {
        const p = at(n), r = rad(key, n), main = key === 'claude';
        const state = states.get(key), arrived = bursts.findLast(b => b.key === key), sending = [...trips].find(t => t.from === key && !t.quiet);
        const color = main ? state?.color || arrived?.color || coreColor : state?.color || arrived?.color || beats.get(key) || sending?.color;
        const lit = !!color && (!main || active || state), dim = focused && !lit && !main;
        c.globalAlpha = dim ? 0.45 : 1;
        if (lit || main) { c.shadowColor = color || GOLD; c.shadowBlur = main ? (active ? 34 : 18) : 22; }
        const g = c.createRadialGradient(p.x - r * 0.3, p.y - r * 0.35, r * 0.1, p.x, p.y, r);
        g.addColorStop(0, main ? '#fff4d6' : lit ? color : '#3a2d52'); g.addColorStop(main ? 0.45 : 0.7, main ? color || GOLD : lit ? color + '66' : '#1d1530'); g.addColorStop(1, main ? '#3a2408' : '#120c1e');
        c.fillStyle = g; c.beginPath(); c.arc(p.x, p.y, r, 0, 7); c.fill(); c.shadowBlur = 0;
        circle(p, r, lit ? color : '#ffffff', lit ? 1.5 : 1, dim ? 0.12 : lit ? 0.9 : 0.25);
        if (main) {
          // one slow orbit, a little faster while working
          circle(p, r * 1.45, color || GOLD, 1, 0.14);
          if (lively()) { const a = now / (active ? 900 : 5000); c.globalAlpha = active ? 0.8 : 0.35; c.strokeStyle = color || GOLD; c.lineWidth = 2; c.beginPath(); c.arc(p.x, p.y, r * 1.45, a, a + 1.1); c.stroke(); }
          text(clip(n.lb, 12), p.x, p.y, Math.max(12, 17 * Math.min(1.2, unit() + 0.3)), '#1a1206', 700);
        } else {
          // an orb sitting above Claude has its wire running down, so its words go to the right instead
          const side = nodes.claude && n.p[1] < nodes.claude.p[1] - 0.2;
          const lx = side ? p.x + r + 10 : p.x, ly = side ? p.y - 7 : p.y + r + 13;
          text(clip(n.lb, 16), lx, ly, Math.max(11, 13 * Math.min(1.2, unit() + 0.3)), dim ? MUTED : INK, 600, side ? 'left' : 'center');
          const sub = landed.get(key) && now - landed.get(key).at < 6000 ? landed.get(key).text : n.sub;
          if (sub) { c.globalAlpha = dim ? 0.5 : 1; c.font = '500 11px "JetBrains Mono",Consolas,monospace'; c.fillStyle = landed.get(key)?.text === sub ? (landed.get(key).color) : MUTED; c.textAlign = side ? 'left' : 'center'; c.fillText(clip(sub, 26), lx, ly + 15); }
        }
        const cnt = counts.get(key);
        if (cnt.uses || cnt.fails) {
          const s = [cnt.uses && String(Math.min(99, cnt.uses)), cnt.fails && '✕' + cnt.fails].filter(Boolean).join('  ');
          c.font = '600 10px "JetBrains Mono",Consolas,monospace'; const w = c.measureText(s).width + 10, x = p.x + r * 0.7, y = p.y - r * 0.95;
          c.globalAlpha = dim ? 0.5 : 1; c.fillStyle = cnt.fails ? '#5a0d18' : '#241a36'; c.beginPath(); c.roundRect(x, y - 8, w, 16, 8); c.fill();
          c.fillStyle = '#fff'; c.textAlign = 'left'; c.textBaseline = 'middle'; c.fillText(s, x + 5, y + 0.5);
        }
      }
      c.globalAlpha = 1;
    }

    function loop() {
      draw();
      const busy = trips.size || held || bursts.length || trails.length || dots.length || [...grow.values()].some(v => v > 0.01 && v < 0.99);
      timer = setTimeout(() => requestAnimationFrame(loop), busy ? FRAME_MS : calm.matches ? 250 : 60);
    }

    return {
      nodes, counts,
      start() { if (!timer) loop(); },
      addNode, removeNode,
      link(a, b) { links.push([a, b]); },
      unlink(key) { for (let i = links.length - 1; i >= 0; i--) if (links[i].includes(key)) links.splice(i, 1); },
      trip(p) {
        if (!nodes[p.from] || !nodes[p.to]) return Promise.resolve();
        if (p.to === 'helper' || p.from === 'helper') nodes.helper.dim = false;
        const t = { ...p, at: performance.now(), seed: seed++ };
        const arrive = () => {
          if (p.quiet) return;
          bursts.push({ key: p.to, color: p.color, at: performance.now() });
          if (p.label) landed.set(p.to, { text: p.label, color: p.color, at: performance.now() });
          if (p.from !== p.to) trails.push({ from: p.from, to: p.to, color: p.color, at: performance.now() });
        };
        if (!lively()) { arrive(); return Promise.resolve(); }
        trips.add(t);
        return new Promise(done => setTimeout(() => { trips.delete(t); arrive(); done(); }, TRIP_MS));
      },
      hold(from, to, color) { held = { from, to, color }; },
      beats(map) { beats = new Map(Object.entries(map)); if (!beats.size) held = null; if (beats.has('helper') && nodes.helper) nodes.helper.dim = false; },
      release() { held = null; },
      mark(key, color) { if (color) states.set(key, { color }); else states.delete(key); },
      /** The bubble already matches the working orb's colour, so no line is drawn to it. Kept so map.js needs no change. */
      point() {},
      dot() { if (lively() && dots.length < MAX_DOTS) dots.push({ at: performance.now(), white: seed++ % 4 === 0 }); },
    };
  }

  globalThis.ReactorUI = { create };
})();

// Pure maths for the 3D reactor map: the camera, dragging, the saved layout and the per-orb counters. No DOM here.
(function () {
  'use strict';
  const F = 900, PITCH = [-0.15, 1.25], ZOOM = [0.5, 2];
  const VIEW = { yaw: 0.35, pitch: 0.36, zoom: 1 };
  const FAIL = '#ff4d5e'; // the failure colour in map-model.js
  const clamp = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));
  const fit = box => Math.min(box.w / 1000, box.h / 480);
  const trig = v => [Math.cos(v.yaw), Math.sin(v.yaw), Math.cos(v.pitch), Math.sin(v.pitch)];
  const scale = (depth, view, box) => (F / Math.max(F * 0.2, F + depth)) * view.zoom * fit(box);

  /** A point in the scene -> {x, y} on screen, `s` its size factor and `depth` (bigger is further away). */
  function project([x, y, z], view, box) {
    const [cy, sy, cp, sp] = trig(view);
    const X = x * cy - z * sy, Z = x * sy + z * cy, Y = y * cp + Z * sp, depth = -y * sp + Z * cp;
    const s = scale(depth, view, box);
    return { x: box.w / 2 + X * s, y: box.h / 2 + 6 + Y * s, s, depth };
  }

  /** The point at that depth which projects to the screen position: how an orb is slid by dragging. */
  function unproject(mx, my, depth, view, box) {
    const [cy, sy, cp, sp] = trig(view);
    const s = scale(depth, view, box);
    const X = (mx - box.w / 2) / s, Y = (my - box.h / 2 - 6) / s, Z = Y * sp + depth * cp;
    return [X * cy + Z * sy, Y * cp - depth * sp, -X * sy + Z * cy];
  }

  const radius = (node, at) => Math.max(8, node.r * at.s);

  /** The front-most orb under the pointer, or null. */
  function hit(mx, my, nodes, view, box) {
    let best = null;
    for (const [key, node] of Object.entries(nodes)) {
      const at = project(node.p, view, box);
      if (Math.hypot(mx - at.x, my - at.y) <= radius(node, at) + 8 && (!best || at.depth < best.at.depth)) best = { key, at };
    }
    return best;
  }

  const num = (v, dflt) => (typeof v === 'number' && Number.isFinite(v) ? v : dflt);
  const KEYS = ['you', 'cloud', 'helper', 'files', 'term', 'web'];
  const point = q => Array.isArray(q) && q.length === 3 && q.every(n => Number.isFinite(n) && Math.abs(n) < 5000);

  /** Saved text -> a layout that is safe to use, whatever the text was. */
  function readLayout(text) {
    let v = null;
    try { v = JSON.parse(text); } catch { /* use the defaults */ }
    if (!v || typeof v !== 'object') return { p: {}, ...VIEW, arranged: false };
    const p = {};
    for (const [k, q] of Object.entries(v.p || {})) if ((KEYS.includes(k) || k.startsWith('stack:')) && point(q)) p[k] = q;
    return { p, yaw: num(v.yaw, VIEW.yaw), pitch: clamp(num(v.pitch, VIEW.pitch), PITCH), zoom: clamp(num(v.zoom, VIEW.zoom), ZOOM), arranged: v.arranged === true };
  }

  /** How often each place was used, and how often something came back from it failed. From real packets only. */
  function counter() {
    const map = new Map();
    const row = k => { if (!map.has(k)) map.set(k, { uses: 0, fails: 0 }); return map.get(k); };
    return {
      add(p) {
        if (p.quiet || p.summary) return;
        if (p.from === 'claude' && p.to !== 'you' && p.to !== 'claude') row(p.to).uses++;
        if (p.to === 'claude' && p.color === FAIL) row(p.from).fails++;
      },
      get: k => ({ uses: 0, fails: 0, ...map.get(k) }),
      reset: () => map.clear(),
    };
  }

  const STACK = [[430, -150, -230], [450, -30, -300], [400, -190, 60], [470, 110, -200]];
  const stackSpot = i => [...STACK[i % STACK.length]];

  globalThis.ReactorModel = { PITCH, ZOOM, VIEW, FAIL, clamp, project, unproject, radius, hit, readLayout, counter, stackSpot };
})();

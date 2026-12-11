// The token instrument: an analog gauge and a 60 s oscilloscope. Used by the dock and by the stream view.
// It only draws what the server measured. All text goes in through textContent.
(function () {
  'use strict';
  const M = globalThis.ClaudeGlassMeterModel;
  const SPAN = 60_000;
  const STALE_MS = 2500;      // no message this long: show no signal rather than an old reading
  const FRAME_MS = 33;        // at most 30 frames a second, and only while something moves
  const SPARK_MS = 450;       // how long one Geiger spark stays on the dial
  const GOLD = '#d9a93a', LIT = '#ffe29a', HOT = '#e8435c', DIM = '#8f8482';
  const MONO = '"JetBrains Mono","Cascadia Mono",Consolas,monospace';

  const el = (tag, cls, parent, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; parent?.append(e); return e; };
  const set = (e, text) => { if (e.textContent !== text) e.textContent = text; };
  const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } } };

  function create(host, opts = {}) {
    const stream = opts.mode === 'stream';
    const root = el('section', 'meter' + (stream ? ' m-stage' : ''), host);
    root.setAttribute('aria-label', 'Token activity instrument');

    // ---- header ----
    const head = el('header', 'm-head', root);
    el('i', 'm-lamp', head);
    const stateText = el('b', 'm-state', head, 'NO TELEMETRY');
    const replayChip = el('span', 'm-chip m-replay', head); replayChip.hidden = true;
    const miniRate = el('span', 'm-mini', head);
    el('span', 'm-sp', head);
    const button = (text, title) => { const b = el('button', 'm-btn', head, text); b.type = 'button'; b.title = title; return b; };
    const soundBtn = button('Clicks off', 'Geiger-style clicks that follow the token rate. Off until you turn it on.');
    soundBtn.setAttribute('aria-pressed', 'false');
    let expandBtn = null, foldBtn = null;
    if (!stream) {
      const link = el('a', 'm-btn', head, 'Stream view');
      link.href = '/stream'; link.target = '_blank'; link.rel = 'noopener';
      link.title = 'Opens a page with only this instrument, safe to show on a livestream. Use its address as an OBS browser source.';
      expandBtn = button('Expand', 'Fill the window with the instrument');
      foldBtn = button('Hide', 'Fold the instrument down to one line');
    }

    // ---- gauge ----
    const gauge = el('div', 'm-gauge', root);
    const gaugeCanvas = el('canvas', '', gauge);
    gaugeCanvas.setAttribute('role', 'img');
    gauge.title = 'Sparks and clicks are random pulses that get busier with the live estimate. One pulse is not one token.';
    const readout = el('div', 'm-readout', gauge);
    const rateText = el('b', 'm-rate', readout, '—');
    el('span', 'm-unit', readout, 'tok/s · live estimate');
    el('span', 'm-unit', readout, 'spark activity ≠ token count');
    const stamp = el('div', 'm-stamp', gauge);
    const stampTitle = el('b', '', stamp, 'NO SIGNAL');
    const stampWhy = el('span', '', stamp);

    // ---- live figures ----
    const live = el('dl', 'm-live', root);
    const figure = (label, title, cls = '') => { const d = el('div', cls, live); d.title = title; el('dt', '', d, label); return el('dd', '', d, '—'); };
    const nowText = figure('Now tok/s', 'Tokens per second right now (live estimate)', 'm-nowfig');
    const peakText = figure('Peak since start', 'Fastest tokens per second since this terminal or replay started (estimate)');
    const avgText = figure('Avg /s', 'Average over the time tokens were arriving; pauses are left out (estimate)');
    el('span', 'm-long', avgText.previousSibling, ' generating');
    const turnValue = figure('This turn ≈', "Claude Code's own on-screen count for the current prompt, across all its requests (estimate; steps of 100 above 999)");

    // ---- oscilloscope ----
    const scope = el('div', 'm-scope', root);
    const scopeCanvas = el('canvas', '', el('div', 'm-trace', scope));
    scopeCanvas.setAttribute('role', 'img');
    scopeCanvas.setAttribute('aria-label', 'Token rate over the last 60 seconds');
    const cap = el('div', 'm-cap', scope);
    el('span', '', cap, '−60 s');
    el('span', '', cap, '── live ≈    ◆ finished request, exact output');
    el('span', '', cap, 'now');

    // ---- context battery: fills as this chat's memory fills ----
    const battery = el('div', 'm-battery', scope);
    const batteryFill = el('u', '', el('i', '', battery));
    const batteryText = el('b', '', battery, '—');
    if (opts.hideLimits) battery.hidden = true;

    // ---- one line of exact and plan figures, for the small dock bar ----
    const strip = el('div', 'm-strip', root);
    const stripUsage = el('span', '', strip);
    const stripPlan = el('span', '', strip);

    // ---- measured usage ----
    const exact = el('div', 'm-exact', root);
    const table = el('table', '', exact);
    const hrow = el('tr', '', table);
    const corner = el('th', '', hrow); el('span', 'm-chip m-ok', corner, 'EXACT');
    for (const h of ['Input', 'Output', 'Cache read', 'Cache write']) el('th', '', hrow, h);
    const usageRow = label => { const tr = el('tr', '', table); const th = el('th', '', tr, label); return { th, cells: ['input', 'output', 'cacheRead', 'cacheWrite'].map(() => el('td', '', tr, '—')) }; };
    const lastRow = usageRow('Last model call');
    const sessionRow = usageRow('Session');
    const extra = el('p', 'm-note', exact);

    // ---- plan and context ----
    const plan = el('div', 'm-plan', root);
    const bar = label => { const d = el('div', 'm-bar', plan); el('span', '', d, label); const t = el('i', '', d); const fill = el('u', '', t); const v = el('b', '', d, '—'); const s = el('small', '', d); return { d, fill, v, s }; };
    const bars = { fiveHour: bar('Plan · 5 hour'), sevenDay: bar('Plan · 7 day'), spend: bar('Spend limit'), context: bar('Context window') };
    const planNote = el('p', 'm-note', plan);
    if (opts.hideLimits) plan.hidden = true;

    // ---- state ----
    let snap = null, points = [], receivedAt = 0, down = 'Connecting to ' + (globalThis.Brand?.name || 'the dashboard') + '…';
    let needle = M.angleFor(null), frame = 0, lastDraw = 0, lastStep = 0;
    let face = null, faceKey = '';
    let sparks = [];                // {born, along: 0 at the needle .. 1 at zero, reach}
    const calm = matchMedia('(prefers-reduced-motion: reduce)');

    const stale = () => !!down || !snap || performance.now() - receivedAt > STALE_MS;
    const liveRate = () => (stale() || snap.live.status !== 'ok' ? null : snap.live.rate);
    // Meter time now: the server's time plus what has passed since, so the scope scrolls smoothly between messages.
    const meterNow = () => (snap ? snap.now + Math.min(300, performance.now() - receivedAt) * (snap.replay || 1) : 0);

    function paintText() {
      const gone = stale();
      const state = gone ? 'unavailable' : snap.state;
      const info = M.stateInfo(state);
      root.dataset.state = state;
      root.style.setProperty('--s', info.color);
      set(stateText, info.label);
      const rate = liveRate();
      set(rateText, M.est(rate));
      set(nowText, M.est(rate));
      stamp.title = '';
      set(miniRate, rate === null ? 'no reading' : `≈${rate} tok/s`);
      root.dataset.signal = rate === null ? 'none' : 'ok';
      stamp.hidden = rate !== null;
      const status = gone ? 'off' : snap.live.status;
      set(stampTitle, status === 'none-yet' ? 'NO READING YET' : 'NO SIGNAL');
      set(stampWhy, gone ? (down || 'No readings are arriving.') : snap.live.reason);
      stamp.title = stampWhy.textContent;
      gaugeCanvas.setAttribute('aria-label', `${info.label}. ${rate === null ? 'No token reading.' : `About ${rate} tokens per second.`}`);
      replayChip.hidden = !snap?.replay;
      if (snap?.replay) set(replayChip, `REPLAY ×${snap.replay}`);
      set(peakText, M.est(gone ? null : snap.live.peak));
      set(avgText, M.est(gone ? null : snap.live.avg));
      set(turnValue, M.turnText(gone ? null : snap.live.turn));
      const used = gone || !snap.context ? null : Math.max(0, Math.min(100, snap.context.pct));
      const full = used !== null && used >= 80;
      batteryFill.style.height = (used ?? 0) + '%';
      battery.dataset.full = full ? '1' : '';
      set(batteryText, used === null ? 'N/A' : full ? '/clear' : Math.round(used) + '%');
      battery.title = used === null ? 'Context window: no reading yet.'
        : `Context window ${Math.round(used)}% full.` + (full ? ' Type /clear to start a fresh chat. It erases what Claude remembers of this one.' : '');
      if (!snap) return;
      const fill = (row, u) => ['input', 'output', 'cacheRead', 'cacheWrite'].forEach((k, i) => set(row.cells[i], M.fmt(u ? u[k] : null)));
      fill(lastRow, snap.last);
      fill(sessionRow, snap.session);
      const s = snap.session;
      set(sessionRow.th, s ? `Session (${s.requests})` : 'Session');
      const notes = [];
      if (!s) notes.push('No finished request yet. These come from the transcript when each request ends.');
      if (s?.helperOutput) notes.push(`Helpers wrote ${M.fmt(s.helperOutput)} of the session output.`);
      if (s && (s.otherInput || s.otherOutput)) notes.push(`Not in the table: a second model (advisor) used ${M.fmt(s.otherInput)} in, ${M.fmt(s.otherOutput)} out.`);
      set(extra, notes.join(' '));
      let any = false;
      for (const [key, b] of Object.entries(bars)) {
        const v = key === 'context' ? snap.context : snap.limits?.[key];
        b.d.hidden = !v && key === 'spend';
        if (v) any = true;
        b.d.dataset.empty = v ? '' : '1';
        const pct = v ? Math.min(100, v.pct) : 0;
        b.fill.style.width = pct + '%';
        b.d.dataset.high = pct >= 80 ? '1' : '';
        set(b.v, v ? Math.round(v.pct) + '%' : 'N/A');
        set(b.s, v && key !== 'context' ? M.resetsIn(v.resetsAt, Date.now()) : '');
      }
      set(planNote, snap.limits ? '' : (any ? 'Plan usage: ' : 'Unavailable. ') + (snap.limitsNote || ''));
      const l = snap.last;
      set(stripUsage, l ? `EXACT last model call: in ${M.fmt(l.input)} · out ${M.fmt(l.output)} · cache read ${M.fmt(l.cacheRead)} · write ${M.fmt(l.cacheWrite)}  |  session out ${M.fmt(s.output)}` : 'EXACT: no finished model call yet');
      const pct = v => (v ? Math.round(v.pct) + '%' : 'N/A');
      set(stripPlan, `CONTEXT ${pct(snap.context)}`);
      strip.title = snap.limits ? '' : snap.limitsNote || '';
    }

    // ---- drawing ----
    function fit(canvas) {
      const w = canvas.clientWidth, h = canvas.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
      if (!w || !h) return null;
      const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
      if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
      const g = canvas.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      return { g, w, h, dpr };
    }
    // In the small dock bar the dial fills its box (the number sits beside it); in the big layout it sits above.
    const small = () => !root.classList.contains('m-stage');
    const geometry = (w, h) => {
      if (small()) { const r = Math.min(w * 0.43, h * 0.78); return { cx: w / 2, cy: h - r * 0.16, r }; }
      const r = Math.min(w * 0.46, h * 0.7);
      return { cx: w / 2, cy: Math.min(h - r * 0.36, h / 2 + r * 0.46), r };
    };
    const rad = deg => (-deg * Math.PI) / 180;
    const spot = (c, deg, k) => [c.cx + Math.cos(rad(deg)) * c.r * k, c.cy + Math.sin(rad(deg)) * c.r * k];

    // The dial face is drawn once per size, glow and all, then just copied each frame.
    function drawFace(w, h, dpr) {
      const key = `${w}x${h}@${dpr}${small() ? 's' : 'b'}`;
      if (key === faceKey) return face;
      faceKey = key;
      face = document.createElement('canvas');
      face.width = Math.round(w * dpr); face.height = Math.round(h * dpr);
      const g = face.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const c = geometry(w, h);
      const arc = (from, to, k, width, color) => { g.beginPath(); g.arc(c.cx, c.cy, c.r * k, rad(from), rad(to)); g.lineWidth = width; g.strokeStyle = color; g.stroke(); };
      const glass = g.createRadialGradient(c.cx, c.cy, c.r * 0.1, c.cx, c.cy, c.r * 1.12);
      glass.addColorStop(0, 'rgba(217,169,58,.16)'); glass.addColorStop(1, 'rgba(217,169,58,0)');
      g.fillStyle = glass; g.beginPath(); g.arc(c.cx, c.cy, c.r * 1.12, rad(196), rad(-16)); g.lineTo(c.cx, c.cy); g.fill();
      arc(M.ANGLE_ZERO, M.ANGLE_FULL, 1.09, 1, '#4a2b33');
      arc(M.ANGLE_ZERO, M.ANGLE_FULL, 0.99, Math.max(2, c.r * 0.016), '#5c4a2a');
      arc(M.angleFor(M.HOT_FROM), M.ANGLE_FULL, 0.99, Math.max(4, c.r * 0.045), HOT);
      g.shadowColor = GOLD; g.shadowBlur = 7;
      for (let v = 0; v <= M.SCALE_MAX; v += v < 50 ? 5 : v < 100 ? 10 : 25) {
        const major = M.TICKS.includes(v), a = M.angleFor(v);
        g.beginPath(); g.moveTo(...spot(c, a, 0.99)); g.lineTo(...spot(c, a, major ? 0.87 : 0.93));
        g.lineWidth = major ? Math.max(2, c.r * 0.017) : 1; g.strokeStyle = v >= M.HOT_FROM ? HOT : major ? LIT : GOLD; g.stroke();
      }
      g.fillStyle = LIT; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = `600 ${Math.max(9, c.r * 0.092)}px ${MONO}`;
      for (const v of c.r < 80 ? [0, 25, 100, 300] : M.TICKS) g.fillText(String(v), ...spot(c, M.angleFor(v), c.r < 80 ? 0.68 : 0.755));
      g.shadowBlur = 0;
      // The rest stop below zero.
      g.beginPath(); g.arc(...spot(c, M.ANGLE_PARK, 0.93), Math.max(2.5, c.r * 0.022), 0, Math.PI * 2); g.strokeStyle = DIM; g.lineWidth = 1.5; g.stroke();
      g.fillStyle = DIM; g.font = `600 ${Math.max(7, c.r * 0.06)}px ${MONO}`;
      if (!small()) g.fillText('OFF', ...spot(c, M.ANGLE_PARK + 8, 0.93));
      return face;
    }

    function drawGauge() {
      const f = fit(gaugeCanvas); if (!f) return;
      const { g, w, h, dpr } = f, c = geometry(w, h);
      g.clearRect(0, 0, w, h);
      g.drawImage(drawFace(w, h, dpr), 0, 0, w, h);
      const on = liveRate() !== null, color = M.stateInfo(root.dataset.state).color;
      if (on && needle < M.ANGLE_ZERO - 0.2) {
        // The lit sweep from zero to the needle: readable even when the video is tiny.
        for (const [width, alpha] of [[c.r * 0.13, 0.16], [c.r * 0.06, 0.8]]) {
          g.beginPath(); g.arc(c.cx, c.cy, c.r * 0.93, rad(M.ANGLE_ZERO), rad(needle));
          g.lineWidth = width; g.globalAlpha = alpha; g.strokeStyle = color; g.stroke();
        }
        g.globalAlpha = 1;
      }
      const peak = on ? snap.live.peak : null;
      if (peak > 0) {
        const a = M.angleFor(peak);
        g.beginPath(); g.moveTo(...spot(c, a, 1.02)); g.lineTo(...spot(c, a - 2.2, 1.13)); g.lineTo(...spot(c, a + 2.2, 1.13)); g.closePath(); g.fillStyle = HOT; g.fill();
      }
      // Geiger sparks: they fly off the lit sweep, mostly near the needle, and fade.
      const time = performance.now();
      sparks = on ? sparks.filter(s => time - s.born < SPARK_MS) : [];
      let flash = 0;
      g.lineCap = 'round';
      for (const s of sparks) {
        const age = (time - s.born) / SPARK_MS;
        if (age < 0) continue;      // its click has not sounded yet
        const a = needle + s.along * Math.max(0, M.ANGLE_ZERO - needle), from = 0.96 + age * s.reach;
        const start = spot(c, a, from), end = spot(c, a, from + 0.09 * (1 - age));
        g.beginPath(); g.moveTo(...start); g.lineTo(...end);
        g.globalAlpha = 1 - age;
        g.lineWidth = Math.max(3, c.r * 0.045); g.strokeStyle = color; g.stroke();
        g.lineWidth = Math.max(1, c.r * 0.015); g.strokeStyle = '#fff'; g.stroke();
        flash = Math.max(flash, 1 - age * 3);
      }
      if (flash > 0) {
        g.beginPath(); g.arc(c.cx, c.cy, c.r * (0.17 - flash * 0.05), 0, Math.PI * 2);
        g.globalAlpha = flash * 0.7; g.lineWidth = 2; g.strokeStyle = color; g.stroke();
      }
      g.globalAlpha = 1;
      const tip = spot(c, needle, 0.96), tail = spot(c, needle + 180, 0.12);
      g.lineCap = 'round';
      for (const [width, alpha, ink] of [[c.r * 0.07, 0.2, color], [Math.max(2, c.r * 0.022), 1, on ? '#fff4d6' : '#7d7270']]) {
        g.beginPath(); g.moveTo(...tail); g.lineTo(...tip); g.lineWidth = width; g.globalAlpha = on ? alpha : alpha * 0.7; g.strokeStyle = ink; g.stroke();
      }
      g.globalAlpha = 1; g.lineCap = 'butt';
      g.beginPath(); g.arc(c.cx, c.cy, c.r * 0.075, 0, Math.PI * 2); g.fillStyle = '#1d1216'; g.fill(); g.lineWidth = 2; g.strokeStyle = GOLD; g.stroke();
      readout.style.top = Math.round(c.cy + c.r * 0.1) + 'px';
    }

    function drawScope() {
      const f = fit(scopeCanvas); if (!f) return;
      const { g, w, h } = f, now = meterNow(), floor = h - 7, top = Math.min(24, h * 0.24);
      const x = t => w - ((now - t) / SPAN) * w;
      const y = rate => floor - M.fraction(rate) * (floor - top);
      g.clearRect(0, 0, w, h);
      g.lineWidth = 1; g.strokeStyle = 'rgba(95,191,122,.13)';
      for (let s = 10; s < 60; s += 10) { const px = Math.round(w - (s / 60) * w) + 0.5; g.beginPath(); g.moveTo(px, 0); g.lineTo(px, floor); g.stroke(); }
      g.fillStyle = 'rgba(160,190,165,.65)'; g.font = `500 ${Math.max(8, Math.min(13, h * 0.09))}px ${MONO}`; g.textBaseline = 'bottom'; g.textAlign = 'left';
      for (const v of [25, 100, 200]) { const py = Math.round(y(v)) + 0.5; g.beginPath(); g.moveTo(0, py); g.lineTo(w, py); g.stroke(); g.fillText(String(v), 2, py - 1); }

      // Runs of readings; a missing reading breaks the line and is never drawn as zero.
      const runs = []; let run = null;
      for (const p of points) {
        if (p[1] === null) { run = null; continue; }
        if (!run) runs.push(run = []);
        run.push(p);
      }
      const shade = g.createLinearGradient(0, top, 0, floor);
      shade.addColorStop(0, 'rgba(255,209,102,.42)'); shade.addColorStop(1, 'rgba(255,209,102,.02)');
      for (const r of runs) {
        const path = new Path2D();
        r.forEach((p, i) => (i ? path.lineTo(x(p[0]), y(p[1])) : path.moveTo(x(p[0]), y(p[1]))));
        const area = new Path2D(path); area.lineTo(x(r.at(-1)[0]), floor); area.lineTo(x(r[0][0]), floor); area.closePath();
        g.fillStyle = shade; g.fill(area);
        g.lineJoin = 'round';
        g.strokeStyle = 'rgba(255,209,102,.22)'; g.lineWidth = 5; g.stroke(path);
        g.strokeStyle = LIT; g.lineWidth = 1.6; g.stroke(path);
      }
      // What was going on, as a strip along the bottom.
      const step = (250 / SPAN) * w + 0.8;
      for (const p of points) { g.fillStyle = p[2] === 'unavailable' ? '#38302f' : M.stateInfo(p[2]).color; g.globalAlpha = p[2] === 'idle' ? 0.3 : 0.95; g.fillRect(x(p[0]) - step, h - 5, step, 5); }
      g.globalAlpha = 1;
      g.textAlign = 'center'; g.textBaseline = 'top'; g.fillStyle = '#9fe8b4';
      let labelEnd = -Infinity;
      for (const m of snap?.markers || []) {
        const px = x(m.t);
        if (px < 0 || px > w + 2) continue;
        g.beginPath(); g.moveTo(px, 1); g.lineTo(px + 4, 6); g.lineTo(px, 11); g.lineTo(px - 4, 6); g.closePath(); g.fill();
        const label = M.fmt(m.output), width = g.measureText(label).width;
        const at = Math.min(w - width / 2 - 1, Math.max(width / 2 + 1, px));
        if (at - width / 2 > labelEnd + 4) { g.fillText(label, at, 13); labelEnd = at + width / 2; }
      }
    }

    // One loop. It runs while the needle moves or the trace is live, and sleeps otherwise.
    const target = () => M.angleFor(liveRate());
    const moving = () => Math.abs(needle - target()) > 0.01 || liveRate() > 0 || sparks.length > 0;
    function draw(now) {
      frame = 0;
      if (document.hidden) return;
      if (now - lastDraw >= FRAME_MS - 2) {
        const dt = lastStep ? Math.min(0.25, (now - lastStep) / 1000) : FRAME_MS / 1000;
        lastStep = now; lastDraw = now;
        // ease() expects "bigger target = rising"; the dial's angles run the other way.
        needle = -M.ease(-needle / 180, -target() / 180, dt) * 180;
        drawGauge(); drawScope();
      }
      if (moving()) frame = requestAnimationFrame(draw); else lastStep = 0;
    }
    function wake() { if (!frame && !document.hidden) frame = requestAnimationFrame(draw); }
    function redraw() { lastDraw = 0; wake(); }

    // ---- Geiger pulses: always seen as sparks, heard as clicks only when asked for ----
    let audio = null, click = null, sounding = false;
    // The spacing is random, like a counter's; how many there are follows the measured rate. No rate, no pulses.
    setInterval(() => {
      const count = M.pulseCount(liveRate(), 0.1);
      for (let i = 0; i < count; i++) {
        const delay = Math.random() * 0.1;
        if (!document.hidden && !calm.matches) sparks.push({ born: performance.now() + delay * 1000, along: Math.random() ** 2, reach: 0.05 + Math.random() * 0.13 });
        if (sounding) { const s = audio.createBufferSource(); s.buffer = click; s.connect(audio.destination); s.start(audio.currentTime + delay); }
      }
      if (count) wake();
    }, 100);
    function setSound(on) {
      sounding = on;
      soundBtn.setAttribute('aria-pressed', String(on));
      soundBtn.textContent = on ? 'Clicks on' : 'Clicks off';
      if (!on) { audio?.suspend(); return; }
      audio ||= new AudioContext();
      audio.resume();
      // A browser may hold audio back until the page is clicked (OBS does not). The first click releases it.
      if (audio.state === 'suspended') addEventListener('pointerdown', () => { if (sounding) audio.resume(); }, { once: true });
      if (!click) {
        const n = Math.floor(audio.sampleRate * 0.004);
        click = audio.createBuffer(1, n, audio.sampleRate);
        const d = click.getChannelData(0);
        for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (n / 6)) * 0.35;
      }
    }
    soundBtn.addEventListener('click', () => { setSound(!sounding); opts.after?.(); });
    if (opts.sound) setSound(true);

    // ---- fold and expand (dock only) ----
    function setFolded(on) {
      root.classList.toggle('collapsed', on);
      foldBtn.textContent = on ? 'Show' : 'Hide';
      foldBtn.setAttribute('aria-pressed', String(on));
      store.set('claude-glass.meter.folded', on ? '1' : '');
      redraw();
    }
    function setExpanded(on) {
      if (on && root.classList.contains('collapsed')) setFolded(false);
      root.classList.toggle('expanded', on);
      root.classList.toggle('m-stage', on);
      expandBtn.textContent = on ? 'Shrink' : 'Expand';
      expandBtn.setAttribute('aria-pressed', String(on));
      redraw();
    }
    if (!stream) {
      foldBtn.addEventListener('click', () => { setExpanded(false); setFolded(!root.classList.contains('collapsed')); opts.after?.(); });
      expandBtn.addEventListener('click', () => { setExpanded(!root.classList.contains('expanded')); opts.after?.(); });
      if (store.get('claude-glass.meter.folded')) setFolded(true);
    }

    new ResizeObserver(redraw).observe(gaugeCanvas);
    new ResizeObserver(redraw).observe(scopeCanvas);
    document.addEventListener('visibilitychange', redraw);
    setInterval(() => { if (snap && !down && performance.now() - receivedAt > STALE_MS) { paintText(); redraw(); } }, 1000);
    paintText(); redraw();

    return {
      /** A meter message from the server: {m: snapshot, history?, points?}. */
      update(msg) {
        if (!msg?.m) return;
        down = ''; snap = msg.m; receivedAt = performance.now();
        points = M.mergePoints(msg.history ? [] : points, msg.history || msg.points || [], snap.now);
        paintText(); wake();
      },
      disconnected(reason) { down = reason || 'Disconnected from ' + (globalThis.Brand?.name || 'the dashboard') + '.'; paintText(); redraw(); },
    };
  }

  globalThis.ClaudeGlassMeter = { create };
})();

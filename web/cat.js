// The small cat beside the timer. It reacts only to real events (see cat-model.js): one prey per step, trouble for
// a failure, a frozen "!" when Claude needs you, a rest after you have been away. Moving the mouse over it makes it follow.
(function () {
  'use strict';
  const C = globalThis.ClaudeGlassCat;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const MAX_PREY = 6;
  let cv, c, theme, busy = false, frozen = false, cheerAt = -Infinity, lastAct = '', act = 'look', actAt = 0, actUntil = 0, lastInput = Date.now();
  let cat = { x: 0.3, face: 1 }, prey = [], hover = null, timer = 0, caught = 0;

  const rnd = Math.random;
  function pickTheme() {
    let seed = '';
    try { seed = sessionStorage.getItem('cat.theme') || ''; if (!seed) sessionStorage.setItem('cat.theme', seed = String(Math.random())); } catch { seed = String(Math.random()); }
    return C.themeFor(seed);
  }

  function spawn(kind) {
    if (prey.length >= MAX_PREY) prey.shift();
    prey.push({ x: 0.08 + rnd() * 0.84, kind, born: performance.now(), caught: false });
  }

  function event(ev) {
    if (!cv) return;
    const r = C.react(ev, busy);
    busy = r.busy;
    if (r.freeze) frozen = true; else if (ev && ev.kind !== 'notify') frozen = false;
    if (r.prey) spawn('prey');
    if (r.trouble) spawn('trouble');
    if (r.cheer) { cheerAt = performance.now(); frozen = false; }
    if (ev && ev.kind === 'done') prey = []; // the hunt ends when Claude finishes
  }

  const awake = () => { lastInput = Date.now(); };

  function chooseIdle(now) {
    if (now < actUntil) return;
    act = C.nextIdle(lastAct, rnd()); lastAct = act; actAt = now; actUntil = now + 4000 + rnd() * 4000;
  }

  function text(s, x, y, size, alpha = 1) {
    c.globalAlpha = alpha; c.font = `${size}px "Segoe UI Emoji","Apple Color Emoji",sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(s, x, y);
  }

  function draw() {
    if (document.hidden || !cv.clientWidth) return;
    const w = cv.clientWidth, h = cv.clientHeight, d = Math.min(1.5, devicePixelRatio || 1), now = performance.now();
    if (cv.width !== Math.round(w * d)) { cv.width = Math.round(w * d); cv.height = Math.round(h * d); }
    c.setTransform(d, 0, 0, d, 0, 0); c.clearRect(0, 0, w, h);
    const floor = h - 16, size = Math.min(30, h * 0.2);
    const away = Date.now() - lastInput;
    const sleeping = C.shouldNap(busy, away) && !hover;
    let label = '', mood = 'idle';

    // where the cat wants to be
    let goal = cat.x;
    const target = prey.find(p => !p.caught);
    if (hover !== null) { goal = hover; label = 'following you'; }
    else if (frozen) { label = 'Claude needs you'; mood = 'freeze'; }
    else if (busy && target) { goal = target.x; label = 'hunting'; mood = 'hunt'; }
    else if (busy) { label = 'Claude is working'; mood = 'watch'; }
    else if (sleeping) { label = 'napping'; mood = 'sleep'; }
    else if (now - cheerAt < 2500) { label = 'all done'; mood = 'cheer'; }
    else { chooseIdle(now); label = C.IDLE_WORDS[act]; mood = act; }

    if (!frozen && mood !== 'sleep' && !calm.matches) { const dx = goal - cat.x; if (Math.abs(dx) > 0.01) { cat.x += Math.sign(dx) * Math.min(Math.abs(dx), (busy || hover !== null ? 5 : 1.6) / w); cat.face = dx > 0 ? 1 : -1; } }
    const cx = cat.x * w;

    // prey: caught when the cat reaches it
    for (const p of prey) {
      if (!p.caught && Math.abs(p.x - cat.x) * w < 18) { p.caught = true; p.caughtAt = now; caught++; }
    }
    prey = prey.filter(p => !p.caught || now - p.caughtAt < 500);
    for (const p of prey) {
      const glyph = p.kind === 'trouble' ? theme.trouble : theme.prey;
      const hop = p.caught ? -(now - p.caughtAt) / 12 : Math.sin(now / 160 + p.x * 9) * 2;
      text(glyph, p.x * w, floor - 4 + hop, 20, p.caught ? 1 - (now - p.caughtAt) / 500 : 1);
    }

    // the cat
    let y = floor - 6, rot = 0, glyph = '🐈';
    if (mood === 'sleep') { glyph = '😺'; y += 4; text('💤', cx + 18, y - 22 + Math.sin(now / 700) * 3, 14, 0.8); }
    else if (mood === 'freeze') { glyph = '🙀'; c.fillStyle = '#ffb020'; text('❗', cx + 16, y - 24, 18); }
    else if (mood === 'cheer') { glyph = '😸'; y -= Math.abs(Math.sin(now / 150)) * 10; }
    else if (mood === 'hunt') { y += Math.sin(now / 90) * 1.5; }
    else if (mood === 'groom') { glyph = '🐱'; y -= Math.abs(Math.sin(now / 280)) * 2; }
    else if (mood === 'tail') { rot = now / 220; }
    else if (mood === 'yarn') { text('🧶', cx + cat.face * 26 + Math.sin(now / 300) * 6, floor - 4, 16); }
    else if (mood === 'look') { cat.face = Math.sin(now / 1400) > 0 ? 1 : -1; }
    if (mood === 'stretch') { c.save(); c.translate(cx, y); c.scale(1.25 + Math.sin(now / 500) * 0.08, 0.85); text('🐈', 0, 0, size); c.restore(); }
    else { c.save(); c.translate(cx, y); c.rotate(rot); c.scale(cat.face, 1); text(glyph, 0, 0, size); c.restore(); }

    c.globalAlpha = 0.85; c.fillStyle = frozen ? '#ffb020' : busy ? '#d9a93a' : '#a89a96'; c.font = '600 10px "Space Grotesk","Segoe UI",sans-serif'; c.textAlign = 'right'; c.textBaseline = 'bottom';
    c.fillText(`${label} · caught ${caught}`, w - 8, h - 4);
  }

  function loop() {
    draw();
    const motion = busy || frozen || prey.length || hover !== null || performance.now() - cheerAt < 2500 || !C.shouldNap(busy, Date.now() - lastInput);
    timer = setTimeout(() => requestAnimationFrame(loop), calm.matches ? 500 : motion ? 40 : 250);
  }

  function init() {
    cv = document.getElementById('catHunt'); if (!cv) return;
    c = cv.getContext('2d'); theme = pickTheme(); cv.title = `A cat hunting ${theme.name}. It chases one for each step Claude takes, and rests only after you have been away a while. Move the mouse over the box and it follows.`;
    // The whole banner is the cat's home: the pointer anywhere over it makes the cat follow.
    const home = cv.parentElement;
    home.addEventListener('pointermove', e => { const r = cv.getBoundingClientRect(); hover = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); });
    home.addEventListener('pointerleave', () => { hover = null; });
    for (const e of ['pointerdown', 'keydown']) addEventListener(e, awake, { passive: true });
    addEventListener('pointermove', awake, { passive: true });
    loop();
  }

  globalThis.ClaudeGlassCatUI = { init, event };
})();

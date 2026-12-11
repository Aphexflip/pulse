// Draws the NOW banner and the card log. All text goes in through textContent.
(function () {
  'use strict';
  const L = globalThis.ClaudeGlassLive;
  const $ = id => document.getElementById(id);
  const BUSY = new Set(['thinking', 'reading', 'searching', 'editing', 'running', 'web', 'helper', 'tool']);

  let map = null, showAll = false, spin = null, prevSpin = null, shown = null, cards = [];
  let rate = 0, rateAt = 0; // latest tokens per second, and when it was last seen rising
  const phases = new Map(); // session -> {phase, seen}
  const els = new Map();    // card id -> element

  const sig = p => (p ? `${p.session}|${p.phase}|${p.detail}|${p.since}` : '');
  const setText = (id, text) => { const e = $(id); if (e.textContent !== text) e.textContent = text; };

  // ---- which phase to show: the most recently updated one from a visible session ----
  function pick() { return L.choosePhase([...phases.values()], showAll); }
  function refreshPhase() {
    const next = pick();
    if (sig(next) === sig(shown)) return;
    shown = next;
    globalThis.ClaudeGlassSparkUI?.setPhase(next);
    if (map) map.setPhase(next);
  }
  function setPhase(p, seen = Date.now()) { if (p && typeof p === 'object') { phases.set(p.session, { phase: p, seen }); refreshPhase(); } }
  // On a page load every session arrives at once, so order them by when each phase really began.
  function setPhases(list) { for (const p of list || []) setPhase(p, p.since || Date.now()); }
  function onSpin(s) {
    prevSpin = spin; spin = s;
    const measured = !!s && s.rate !== undefined;
    const r = measured ? (s.rate || 0) : L.tokenRate(prevSpin, spin);
    if (r > 0) { rate = r; rateAt = Date.now(); }
    if (map) map.setStreamRate(measured ? L.dotsFor(r) : L.dotsPerSecond(prevSpin, spin));
  }
  function setShowAll(v) { showAll = !!v; refreshPhase(); }
  function onExit() { phases.clear(); shown = null; globalThis.ClaudeGlassSparkUI?.setPhase(null); if (map) map.setPhase(null); }

  let iconShown = '';
  function paintIcon(phase) { if (phase !== iconShown) { iconShown = phase; $('nIc').replaceChildren(globalThis.ClaudeGlassIcons.icon(phase)); } }

  // ---- the banner ----
  function tick() {
    const now = Date.now();
    const b = L.banner(shown, spin, now, { rate: now - rateAt < 3000 ? rate : 0 });
    const root = $('nowBanner');
    if (root.dataset.c !== b.colorKey) root.dataset.c = b.colorKey;
    root.classList.toggle('stalled', b.stalled);
    paintIcon(shown ? shown.phase : 'idle'); setText('nPh', b.title); setText('nMeans', b.means ? '(' + b.means + ')' : '');
    setText('nStage', b.stageLabel); $('nStage').hidden = !b.stageLabel; setText('nWait', b.waitFor); setText('nDoing', b.doing);
    globalThis.ClaudeGlassMindUI?.live(shown);
    for (const id of ['nPh', 'nWait', 'nDoing', 'nSub']) $(id).parentElement.title = $(id).parentElement.textContent.replace(/\s+/g, ' ').trim();
    setText('nClock', b.clock.toFixed(1) + 's'); setText('nClockLabel', b.clockLabel); setText('nSub', b.sub || ' ');
    $('nMeter').hidden = !(shown && BUSY.has(shown.phase));
    for (const c of cards) {
      if (c.state !== 'running') continue;
      const el = els.get(c.id); if (el) setTextIn(el.querySelector('.r'), ((now - c.startedAt) / 1000).toFixed(1) + 's');
    }
  }
  function setTextIn(e, text) { if (e && e.textContent !== text) e.textContent = text; }

  // ---- the card log ----
  const secs = c => (((c.endedAt ?? Date.now()) - c.startedAt) / 1000).toFixed(1);
  function resultText(c) {
    if (c.state === 'running') return secs(c) + 's';
    if (c.state === 'ask') return 'waiting';
    if (c.state === 'stopped') return 'stopped';
    if (c.kind === 'prompt') return 'sent';
    if (c.kind === 'done') return 'all good';
    return c.state === 'bad' ? `✗ ${secs(c)}s` : `${secs(c)}s ✓`;
  }
  function build() {
    const el = document.createElement('div');
    for (const cls of ['badge', 't', 'r', 'd']) { const d = document.createElement(cls === 'badge' ? 'span' : 'div'); d.className = cls; el.append(d); }
    el.classList.add('pop'); setTimeout(() => el.classList.remove('pop'), 700);
    return el;
  }
  function update(el, c) {
    el.className = `card k-${c.kind}` + (el.classList.contains('pop') ? ' pop' : '');
    el.dataset.state = c.state;
    setTextIn(el.querySelector('.badge'), c.badge);
    const t = el.querySelector('.t'); t.textContent = c.title;
    if (c.means) { const m = document.createElement('span'); m.className = 'means'; m.textContent = ' (' + c.means + ')'; t.append(m); }
    if (c.stat && (c.stat.added || c.stat.removed)) {
      const s = document.createElement('span'); s.className = 'diff';
      const a = document.createElement('i'); a.className = 'a'; a.textContent = '+' + c.stat.added;
      const r = document.createElement('i'); r.className = 'm'; r.textContent = '−' + c.stat.removed;
      s.append(a, r); t.append(s);
    }
    setTextIn(el.querySelector('.d'), c.detail);
    setTextIn(el.querySelector('.r'), resultText(c));
  }
  function renderCards() {
    const root = $('feed');
    const empty = root.querySelector('.empty'); if (empty) empty.remove();
    const keep = new Set(cards.map(c => c.id));
    for (const [id, el] of els) if (!keep.has(id)) { el.remove(); els.delete(id); }
    cards.forEach((c, i) => {
      let el = els.get(c.id);
      if (!el) { el = build(); els.set(c.id, el); }
      update(el, c);
      const ref = root.children[i];
      if (ref !== el) root.insertBefore(el, ref || null);
    });
  }
  function addEvent(ev) {
    if (!ev) return;
    cards = L.applyEvent(cards, ev, ev.ts || Date.now());
    renderCards();
  }

  function init(opts) { map = (opts && opts.map) || null; setInterval(tick, 100); tick(); }

  globalThis.ClaudeGlassLiveUI = { init, addEvent, setPhase, setPhases, onSpin, setShowAll, onExit };
})();

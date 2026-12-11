// Draws the thinking panel and the usage card. All text goes in through textContent.
(function () {
  'use strict';
  const M = globalThis.ClaudeGlassMindModel;
  const $ = id => document.getElementById(id);
  const set = (e, text) => { if (e.textContent !== text) e.textContent = text; };

  let lines = [], snap = null, connected = true;
  const els = new Map(); // key -> element

  // Claude talking you through it: one bubble per step. The newest is on top and glows; older ones slide down and dim.
  const LABEL = {
    think: '💭 THINKING', says: '💬 I SAY', read: '📖 READING A FILE', edit: '✎ CHANGING A FILE', write: '✎ WRITING A FILE', shell: '▶ RUNNING A COMMAND',
    search: '🔍 LOOKING AROUND', web: '🌐 ON THE WEB', agent: '🤝 A HELPER', plan: '🗒 PLANNING', tool: '🔧 USING A TOOL', fail: '✗ SOMETHING FAILED', done: '✅ DONE', ask: '✋ I NEED YOU',
  };
  function render() {
    const root = $('mindFeed');
    if (!lines.length) return;
    root.querySelector('.empty')?.remove();
    const keep = new Set(lines.map(l => l.key));
    for (const [key, el] of els) if (!keep.has(key)) { el.remove(); els.delete(key); }
    let added = false;
    lines.forEach((l, i) => {
      let el = els.get(l.key);
      if (!el) {
        el = document.createElement('li'); el.dataset.tag = l.tag; el.dataset.kind = l.kind || 'tool';
        const tag = document.createElement('b'); tag.textContent = LABEL[l.kind] || l.tag;
        const text = document.createElement('span'); text.textContent = l.text;
        el.append(tag, text);
        if (l.sub) { const sub = document.createElement('small'); sub.textContent = l.sub; el.append(sub); }
        el.title = l.text; els.set(l.key, el); added = true;
      }
      el.classList.toggle('now', i === 0); el.classList.toggle('old2', i === 2); el.classList.toggle('old3', i >= 3);
      if (root.children[i] !== el) root.insertBefore(el, root.children[i] || null);
    });
    if (added) root.scrollTop = 0;
  }
  function add(item) { if (!item) return; lines = M.addItem(lines, item); render(); }

  function drawWindow(prefix, w) {
    $(prefix).hidden = !w;
    if (!w) return;
    set($(prefix + 'Main'), w.main);
    set($(prefix + 'Reset'), w.reset);
    $(prefix + 'Bar').style.width = (w.pct ?? 0) + '%';
    $(prefix).dataset.high = w.pct >= 80 ? '1' : '';
  }
  function drawUsage() {
    const v = M.usageView(snap, Date.now());
    drawWindow('use5', v.five); drawWindow('use7', v.week);
    $('usePace').hidden = !v.pace;
    if (v.pace) { set($('usePace'), v.pace.text); $('usePace').dataset.level = v.pace.level; }
    set($('useFresh'), connected ? v.fresh : 'Disconnected. These figures are no longer updating.');
    set($('useNote'), v.note);
  }
  setInterval(drawUsage, 1000); // the countdown and the reading's age move on their own

  // Called ten times a second with the banner's phase: pulses the left column while Claude is at work.
  function live(phase) {
    const rail = document.querySelector('.rail.left');
    rail.classList.toggle('busy', !!phase && phase.phase !== 'done' && phase.phase !== 'idle');
    const pending = M.pendingThought(phase, lines[0]);
    rail.classList.toggle('pending', pending);
    $('mindNow').hidden = !pending;
    if (!pending) return;
    $('mindFeed').querySelector('.empty')?.remove();
    set($('mindNowClock'), Math.max(0, Math.floor((Date.now() - phase.since) / 1000)) + 's');
  }

  globalThis.ClaudeGlassMindUI = {
    live,
    thought: t => add(M.fromThought(t)),
    event: ev => add(M.fromEvent(ev)),
    usage(msg) { if (msg?.m) { const first = !snap || snap.limitsAt !== msg.m.limitsAt; snap = msg.m; connected = true; if (first) drawUsage(); } },
    disconnected() { connected = false; drawUsage(); },
  };
})();

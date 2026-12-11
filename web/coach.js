// Draws the turn receipt and the coach tile, and raises the "Claude needs you" alert.
(function () {
  'use strict';
  const C = globalThis.ClaudeGlassCoach;
  const $ = id => document.getElementById(id);
  const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } } };

  let turn = null, snap = null, drawn = '', io = null;
  const phases = new Map(); // session -> last phase

  function draw() {
    const r = C.receipt(turn, snap), list = C.tips(turn, snap);
    const key = JSON.stringify([r, list]);
    if (key === drawn) return;
    drawn = key;
    $('receipt').hidden = !r;
    if (r) {
      $('receiptTitle').textContent = r.title;
      $('receiptRows').replaceChildren(...r.rows.map(text => Object.assign(document.createElement('li'), { textContent: text })));
    }
    $('coachTips').replaceChildren(...(list.length ? list : [{ area: '', text: 'Nothing to improve right now. Tips appear here when there is something worth changing.' }]).map(t => {
      const li = document.createElement('li');
      if (t.area) li.append(Object.assign(document.createElement('b'), { textContent: t.area }));
      li.append(t.text);
      if (t.prompt) {
        li.append(Object.assign(document.createElement('code'), { textContent: t.prompt }));
        const use = Object.assign(document.createElement('button'), { type: 'button', className: 'pill btn', textContent: "Put in Claude's box", title: 'Types it into the terminal without sending. Edit it if you like, then press Enter.' });
        // No Enter on the end: nothing is sent, and no credits are used, until you press it yourself.
        use.addEventListener('click', () => { io?.send(t.prompt); io?.focus(); });
        li.append(use);
      }
      if (!t.area) { li.className = 'empty'; li.title = t.text; }
      return li;
    }));
  }

  // ---- alerts: a chime, a glowing border, and a Windows notification when you are looking elsewhere ----
  let on = store.get('claude-glass.alerts') !== 'off', audio = null;
  const btn = $('alertBtn');
  function paintButton() { btn.replaceChildren(globalThis.ClaudeGlassIcons.icon('bell'), on ? 'Alerts on' : 'Alerts off'); btn.setAttribute('aria-pressed', String(on)); }
  // Browsers only allow sound and the permission question after a click or key press.
  function arm() {
    if (!on) return;
    try { audio ||= new AudioContext(); audio.resume(); } catch { /* no audio */ }
    if (globalThis.Notification?.permission === 'default') Notification.requestPermission();
  }
  function chime(waiting) {
    if (!audio) return;
    (waiting ? [660, 880, 660] : [660, 990]).forEach((hz, i) => {
      const o = audio.createOscillator(), g = audio.createGain(), at = audio.currentTime + i * 0.18;
      o.frequency.value = hz; g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(0.16, at + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.3);
      o.connect(g).connect(audio.destination); o.start(at); o.stop(at + 0.32);
    });
  }
  let clearTimer = 0;
  const calm = () => { clearTimeout(clearTimer); delete document.body.dataset.attention; };
  function alertUser(phase) {
    if (!on) return;
    const waiting = phase === 'waiting';
    document.body.dataset.attention = phase;
    chime(waiting);
    clearTimeout(clearTimer);
    if (document.hasFocus()) { clearTimer = setTimeout(calm, 6000); return; } // already looking: a short glow is enough
    if (globalThis.Notification?.permission === 'granted') {
      // Fixed words only: a notification can show on a shared screen, so it carries nothing from the session.
      const n = new Notification(waiting ? 'Claude needs you' : 'Claude is done', { body: waiting ? 'It is waiting for your answer.' : 'Your turn.', tag: 'turn', silent: true });
      n.onclick = () => { window.focus(); n.close(); };
    }
  }
  btn.addEventListener('click', () => { on = !on; store.set('claude-glass.alerts', on ? 'on' : 'off'); paintButton(); if (on) { arm(); chime(false); } else calm(); });
  for (const type of ['pointerdown', 'keydown']) addEventListener(type, () => { arm(); calm(); }, true);
  addEventListener('focus', () => { if (document.body.dataset.attention) { clearTimeout(clearTimer); clearTimer = setTimeout(calm, 2500); } });
  paintButton(); draw();

  // A chime, and a notification with fixed words when the window is not in front. Follows the Alerts button.
  function attention(title, body) {
    if (!on) return;
    chime(true);
    if (!document.hasFocus() && globalThis.Notification?.permission === 'granted') {
      const n = new Notification(title, { body, tag: 'warning', silent: true });
      n.onclick = () => { window.focus(); n.close(); };
    }
  }

  globalThis.ClaudeGlassCoachUI = {
    attention,
    init(options) { io = options; },
    event(ev) { turn = C.turnEvent(turn, ev, snap); draw(); },
    meter(msg) { if (msg?.m) { snap = msg.m; draw(); } },
    // `seed` is for the phases that already exist when the page loads: remembered, never announced.
    phase(p, { seed = false } = {}) {
      if (!p?.dock) return;
      const before = phases.get(p.session);
      phases.set(p.session, p.phase);
      if (!seed && C.shouldAlert(before, p.phase)) alertUser(p.phase);
    },
  };
})();

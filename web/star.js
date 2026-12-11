// Shows the one-time star card (rules in star-model.js). Once it has appeared it is never shown again.
(function () {
  'use strict';
  const S = globalThis.PulseStar;
  const store = { get: k => { try { return localStorage.getItem(k); } catch { return 'asked'; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } } };
  let finished = 0, recorded = true; // until the server says this is a live session, treat it as a replay
  const card = () => document.getElementById('starCard');

  function show() {
    const el = card(); if (!el) return;
    store.set(S.KEY, 'asked');
    el.hidden = false;
  }
  function hide() { const el = card(); if (el) el.hidden = true; }

  function init() {
    const el = card(); if (!el) return;
    el.querySelector('.star-go').href = S.URL;
    el.querySelector('.star-go').addEventListener('click', hide);
    el.querySelector('.star-no').addEventListener('click', hide);
  }
  function setRecorded(r) { recorded = !!r; }
  function event(ev, opts) {
    if (!S.counts(ev, opts)) return;
    finished++;
    if (S.shouldShow({ finished, stored: store.get(S.KEY), recorded })) show();
  }
  globalThis.PulseStarUI = { init, event, setRecorded };
})();

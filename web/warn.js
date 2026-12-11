// The red warning screen, the pace card, the warning controls and the trial review list.
// Text goes in through textContent. Nothing here ever presses Enter.
(function () {
  'use strict';
  const M = globalThis.WarnModel;
  const $ = id => document.getElementById(id);
  const el = (name, text, props = {}) => Object.assign(document.createElement(name), { textContent: text, ...props });
  const ARM_MS = 700, STALE_MS = 600_000;
  const NOTE_TITLE = 'Usage warning', NOTE_BODY = 'Your dashboard has a warning for you.';

  let io = { send() {}, type() {}, focus() {}, bracketed: () => false, attention() {} };
  let settings = { warnings: 'trial', pulse: true }, waiting = false, current = null, armTimer = 0, staleTimer = 0, arming = false;

  // Typing into Claude's box. Never while Claude is asking a question: the keys could answer it.
  function put(text) {
    if (waiting) return false;
    io.type(M.boxText(text, io.bracketed()));
    return true;
  }
  function syncTypeButtons() {
    for (const b of document.querySelectorAll('[data-types]')) {
      b.disabled = waiting || (arming && b.id === 'redFix');
      b.title = waiting ? 'Claude is waiting for you to answer something in the terminal first.' : 'Puts the text in the box. It is not sent.';
    }
  }

  // ---- the red screen ----
  function close() {
    clearTimeout(armTimer);
    current = null;
    $('redAlert').hidden = true;
    io.focus();
  }
  const dismissAll = () => { if (current && !current.sample) for (const w of [current.w, ...current.others]) io.send({ t: 'dismiss', key: w.key }); };

  function warning(msg, { sample = false } = {}) {
    if (!msg?.w) return;
    current = { w: msg.w, others: msg.others || [], sample };
    const text = M.copy(msg.w);
    $('redKicker').textContent = sample ? `SAMPLE · ${text.kicker}` : text.kicker;
    $('redHeadline').textContent = text.headline;
    $('redWhy').textContent = msg.w.why;
    $('redAction').textContent = text.action;
    $('redNote').textContent = text.note;
    $('redOthers').replaceChildren(...current.others.map(o => el('li', o.why)));
    $('redFix').textContent = msg.w.fix.label;
    $('redAlert').hidden = false;
    syncTypeButtons();
    // The buttons wake after a moment, so a key you were already pressing cannot choose one.
    const buttons = [$('redFix'), $('redGo'), $('redUnhelpful')];
    arming = true;
    for (const b of buttons) b.disabled = true;
    $('redBox').focus();
    clearTimeout(armTimer);
    armTimer = setTimeout(() => {
      arming = false;
      for (const b of buttons) b.disabled = false;
      syncTypeButtons();
      ($('redFix').disabled ? $('redBox') : $('redFix')).focus();
    }, ARM_MS);
    if (!sample) io.attention(NOTE_TITLE, NOTE_BODY);
  }

  // ---- the pace card ----
  function hidePace() {
    clearTimeout(staleTimer);
    $('paceCard').hidden = true;
    $('paceStrip').hidden = true;
  }
  function drawPace(pace, tips, sample) {
    const urgent = pace.level === 'urgent';
    $('paceCard').hidden = false;
    $('paceCard').dataset.level = pace.level;
    $('paceHead').textContent = (sample ? 'SAMPLE · ' : '') + (urgent ? '🔥 You’re about to run out' : '⚠️ At this pace you run out before the reset');
    $('paceNumbers').textContent = `5-hour limit: ${Math.round(pace.pct)}% used · about ${pace.perHour}% an hour (estimate) · out in about ${M.duration(pace.outInMs)}`;
    const [gap, target] = M.paceLines(pace);
    $('paceGap').textContent = gap;
    $('paceTarget').textContent = `🎯 ${target}`;
    $('paceTips').replaceChildren(...(tips || []).map(tip => {
      const li = el('li', tip.text);
      li.append(el('small', tip.general ? 'General tip.' : `Why: ${tip.why}`));
      if (tip.insert) {
        const b = el('button', 'Put it in the box', { type: 'button', className: 'pill btn' });
        b.dataset.types = '1';
        b.addEventListener('click', () => { if (!sample) put(tip.insert); io.focus(); });
        li.append(b);
      } else if (tip.action === 'summary-off') {
        const b = el('button', 'Turn off', { type: 'button', className: 'pill btn' });
        b.addEventListener('click', () => { if (!sample) io.send({ t: 'settings', set: { summary: false } }); b.disabled = true; io.focus(); });
        li.append(b);
      }
      return li;
    }));
    $('paceStrip').hidden = !urgent;
    $('paceStrip').textContent = `${sample ? 'SAMPLE · ' : ''}🚨 SLOW DOWN: about ${M.duration(pace.outInMs)} of usage left (estimate)`;
    syncTypeButtons();
  }
  function pace(msg, { sample = false } = {}) {
    hidePace();
    if (!msg?.pace || msg.pace.level === 'calm') return;
    drawPace(msg.pace, msg.tips, sample);
    // With no newer reading for a while, an Urgent card steps back down to Watch.
    if (msg.pace.level === 'urgent' && !sample) staleTimer = setTimeout(() => drawPace({ ...msg.pace, level: 'watch' }, msg.tips, false), STALE_MS);
    if (msg.pace.announce && !sample) io.attention(NOTE_TITLE, NOTE_BODY);
  }

  // ---- controls and the review list ----
  function applySettings(msg) {
    if (!msg?.settings) return;
    settings = msg.settings;
    $('warnMode').value = settings.warnings;
    $('pulseToggle').checked = settings.pulse;
    document.body.classList.toggle('nopulse', !settings.pulse);
    $('missedBtn').disabled = settings.warnings === 'off';
    if (settings.warnings !== 'on') hidePace();
  }
  function trial(msg) {
    const entries = (msg.entries || []).slice().reverse();
    $('trialList').replaceChildren(...(entries.length ? entries.map(e => el('li', `${new Date(e.t).toLocaleString()} · ${M.entryText(e)}`)) : [el('li', 'Nothing recorded yet.')]));
    $('trialPanel').hidden = false;
    $('trialClose').focus();
  }

  const SAMPLES = {
    red: () => warning({ w: { rule: 'loop', key: 'sample', level: 3, why: 'The same command failed the same way 3 times, with no file edits by Claude in between.', fix: { label: 'Put that request in the box', text: 'Show me the exact error first.' } }, others: [] }, { sample: true }),
    pace: level => pace({
      pace: level === 'urgent'
        ? { level, pct: 78, perHour: 33, outInMs: 40 * 60_000, gapMs: 90 * 60_000, targetPerHour: 10 }
        : { level: 'watch', pct: 17, perHour: 26, outInMs: 188 * 60_000, gapMs: 72 * 60_000, targetPerHour: 19 },
      tips: [
        { text: 'Starting a new topic? Clear the chat first.', why: 'Chat memory is 62% full.', insert: '/clear' },
        { text: 'Turn the summary card off.', why: 'It uses extra tokens. The amount is not measured.', action: 'summary-off' },
        { text: 'Save big jobs for after the reset.', general: true },
      ],
    }, { sample: true }),
  };

  function init(hooks) {
    io = { ...io, ...hooks };
    $('redFix').addEventListener('click', () => {
      if (!current) return;
      if (!current.sample && !put(current.w.fix.text)) return;
      dismissAll(); close();
    });
    $('redGo').addEventListener('click', () => { dismissAll(); close(); });
    $('redUnhelpful').addEventListener('click', () => {
      if (current && !current.sample) io.send({ t: 'feedback', kind: 'unhelpful', rule: current.w.rule });
      dismissAll(); close();
    });
    // The keyboard stays inside the warning while it is up. Esc closes it; the next Esc reaches Claude.
    $('redAlert').addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); dismissAll(); close(); return; }
      if (e.key !== 'Tab') return;
      const list = [...$('redAlert').querySelectorAll('button:not(:disabled)')];
      if (!list.length) { e.preventDefault(); return; }
      const i = list.indexOf(document.activeElement);
      e.preventDefault();
      list[(i + (e.shiftKey ? -1 : 1) + list.length) % list.length].focus();
    });

    $('warnMode').addEventListener('change', e => { io.send({ t: 'settings', set: { warnings: e.target.value } }); io.focus(); });
    $('pulseToggle').addEventListener('change', e => { io.send({ t: 'settings', set: { pulse: e.target.checked } }); io.focus(); });
    $('missedBtn').addEventListener('click', () => {
      io.send({ t: 'feedback', kind: 'missed', rule: 'other' });
      $('missedBtn').textContent = 'Noted ✓';
      setTimeout(() => { $('missedBtn').textContent = 'It should have warned me'; }, 2000);
      io.focus();
    });
    $('trialBtn').addEventListener('click', () => io.send({ t: 'trial', op: 'list' }));
    $('trialClear').addEventListener('click', () => io.send({ t: 'trial', op: 'clear' }));
    $('trialClose').addEventListener('click', () => { $('trialPanel').hidden = true; io.focus(); });
    $('previewRed').addEventListener('click', () => SAMPLES.red());
    let next = 'watch';
    $('previewPace').addEventListener('click', () => {
      if (next === 'off') hidePace(); else SAMPLES.pace(next);
      next = { watch: 'urgent', urgent: 'off', off: 'watch' }[next];
      io.focus();
    });
  }

  /** What Claude is doing right now, so nothing is typed while it asks a question. */
  function phase(p) {
    if (!p?.dock) return;
    waiting = p.phase === 'waiting';
    syncTypeButtons();
  }

  globalThis.WarnUI = { init, warning, pace, trial, phase, settings: applySettings };
})();

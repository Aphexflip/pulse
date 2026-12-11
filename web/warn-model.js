// Pure wording for the warnings, and the one rule for putting text in Claude's box. No DOM here.
(function () {
  'use strict';

  /** Text that can be typed into the terminal without ever pressing Enter. */
  function boxText(text, bracketed) {
    const clean = String(text ?? '').replace(/\r\n?/g, '\n').replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, '').replace(/\n+$/, '');
    if (!clean.includes('\n')) return clean;
    // With bracketed paste the terminal takes new lines as text. Without it they would send, so they become spaces.
    return bracketed ? `\x1b[200~${clean}\x1b[201~` : clean.split('\n').map(l => l.trim()).filter(Boolean).join(' ');
  }

  function duration(ms) {
    const mins = Math.max(0, Math.round(ms / 60_000));
    return mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h ${mins % 60}m`;
  }

  const paceLines = pace => [`About ${duration(pace.gapMs)} without usage before it resets.`, `Stay under about ${pace.targetPerHour}% an hour to make it.`];

  // These arrive as the request goes out: the screen must not pretend it can still stop it.
  const SENT = 'Your request has already gone. To change it first, close this and press Esc in the terminal.';
  const COPY = {
    memory: { kicker: '⚠️ HEADS UP', headline: 'This chat is nearly full', action: 'New topic? Type /clear. Same topic? /compact shrinks the history, but making that summary uses some allowance too.', note: SENT },
    limit: { kicker: '⚠️ HEADS UP', headline: 'You’re nearly out of usage', action: 'Finish only the smallest step, save it, and stop.', note: SENT },
    repeat: { kicker: '⚠️ HEADS UP', headline: 'You’ve asked this before', action: 'Say what you see on screen now, and what you want instead.', note: SENT },
    loop: { kicker: '🔥 BEFORE IT’S TOO LATE', headline: 'You’re stuck in a loop', action: 'Make Claude show the exact error and explain its fix before it tries again.', note: 'This warning does not stop Claude. Close it, then press Esc in the terminal to stop.' },
  };
  const copy = w => COPY[w.rule] || COPY.limit;

  const NAMES = { memory: 'chat memory', limit: 'plan limit', repeat: 'repeated request', loop: 'stuck failing' };
  function entryText(e) {
    const name = NAMES[e.rule] || e.rule;
    if (e.kind === 'would-warn') return `Would have warned: ${name} (${e.pct !== undefined ? `${e.pct}%` : `${e.count} times`})`;
    if (e.kind === 'pace') return `Pace level: ${e.rule} (${e.pct}%${e.minutes !== undefined ? `, out in about ${duration(e.minutes * 60_000)}` : ''})`;
    if (e.kind === 'session') return `Session start: ${e.rule}`;
    if (e.kind === 'missed') return 'You said it should have warned you';
    return `You said a warning was not helpful: ${name}`;
  }

  globalThis.WarnModel = { boxText, duration, paceLines, copy, entryText };
})();

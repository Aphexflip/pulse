// Pure rules for the summary card. The words come from Claude's reply; the counts and failures come from hooks,
// so what Claude says about itself can never hide a step that failed.
(function () {
  'use strict';
  const C = globalThis.ClaudeGlassCoach;
  // A reply is read from the transcript, which can land a moment after the "finished" hook.
  const WAIT_MS = 5000;
  const quiet = new Set(['prompt', 'done', 'notify', 'session']);

  /** state + one hook event or one reply item -> state. */
  function turnSummary(state, type, value) {
    if (type === 'event') {
      if (value.kind === 'prompt') return { turn: C.turnEvent(null, value, null), summary: null, tail: '' };
      if (!state) return state;
      const next = { ...state, turn: C.turnEvent(state.turn, value, null) };
      // Claude carried on after writing a summary, so that summary is out of date.
      // After the finish it stays: background helpers can still send steps, and the next request clears it anyway.
      if (value.phase === 'start' && !quiet.has(value.kind) && !state.turn.endedAt && state.summary && value.ts > state.summary.at) next.summary = null;
      return next;
    }
    if (!state || value.at < state.turn.startedAt) return state;
    if (value.summary) return { ...state, summary: { ...value.summary, at: value.at } };
    if (value.kind === 'note') return { ...state, tail: value.tail || value.text };
    return state;
  }

  const many = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const took = ms => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? s + 's' : `${Math.floor(s / 60)}m ${s % 60}s`; };

  /** What the card shows, or null while there is nothing to show. */
  function view(state, now) {
    if (!state) return null;
    const { turn, summary, tail } = state;
    if (!summary && !turn.endedAt) return null;
    const facts = [turn.endedAt ? `Took ${took(turn.endedAt - turn.startedAt)}, waits included` : '', many(turn.files.length, 'file') + ' changed', many(turn.commands, 'command')].filter(Boolean).join(' · ');
    const warning = turn.failures ? `${many(turn.failures, 'step')} failed during this request.` : '';
    if (summary) return { state: 'ready', did: summary.did, todo: summary.todo, facts, warning, tail: '' };
    const waiting = now - turn.endedAt < WAIT_MS;
    return { state: waiting ? 'waiting' : 'missing', did: [], todo: [], facts, warning, tail: waiting ? '' : tail.slice(-300) };
  }

  globalThis.ClaudeGlassSummary = { WAIT_MS, turnSummary, view };
})();

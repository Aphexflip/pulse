// Pure rules for the turn receipt, the coach tile and the alerts. No AI calls: everything comes from what the
// Pulse already sees, so it costs no credits.
(function () {
  'use strict';
  const fresh = (e, snap) => ({
    startedAt: e.ts, endedAt: null, prompt: (/“([\s\S]*)”/.exec(e.text || '') || [])[1] || '',
    files: [], commands: 0, failures: 0, lookups: 0,
    out0: snap?.session ? snap.session.output : snap ? 0 : null, pct0: snap?.limits?.fiveHour?.pct ?? null,
  });

  /** One hook event -> the current turn. `snap` is the meter reading at that moment. */
  function turnEvent(turn, e, snap) {
    if (e.kind === 'prompt') return fresh(e, snap);
    if (!turn) return turn;
    if (e.kind === 'done') return { ...turn, endedAt: e.ts };
    const t = { ...turn };
    if (e.phase === 'end') { if (e.failed) t.failures++; return t; }
    if ((e.kind === 'edit' || e.kind === 'write') && !t.files.includes(e.target)) t.files = [...t.files, e.target];
    if (e.kind === 'shell') t.commands++;
    if (e.kind === 'read' || e.kind === 'search') t.lookups++;
    return t;
  }

  const many = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const num = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const took = ms => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? s + 's' : `${Math.floor(s / 60)}m ${s % 60}s`; };

  function receipt(turn, snap) {
    if (!turn?.endedAt) return null;
    const rows = [many(turn.files.length, 'file') + ' changed', many(turn.commands, 'command') + (turn.failures ? ` · ${turn.failures} failed` : '')];
    const out = snap?.session && turn.out0 !== null ? snap.session.output - turn.out0 : null;
    if (out > 0) rows.push(`${num(out)} output tokens this turn, helpers included`);
    const pct = snap?.limits?.fiveHour?.pct ?? null;
    if (pct !== null && turn.pct0 !== null) rows.push(pct < turn.pct0 ? `5-hour limit: ${Math.round(pct)}% (it reset during this turn)` : `5-hour limit: ${Math.round(turn.pct0)}% → ${Math.round(pct)}%`);
    return { title: `Request took ${took(turn.endedAt - turn.startedAt)}, waits included`, rows };
  }

  // A short reply to Claude's question is not a vague request.
  const ANSWER = /^(\/|(y|n|yes|no|yep|ok|okay|sure|go|continue|do it|thanks|great|perfect)\b|\d)/i;

  // Ready-made words for acting on a tip. One line each: they are typed into Claude's box, never sent by Pulse.
  const FRUGAL = 'Keep credit use low from now on: no helpers or extra test runs unless I ask, read only the files you need, and keep replies short.';
  const WRAP_UP = 'Finish only the smallest working step, save it, list what is left in a few lines, and stop.';
  const SONNET = '/model sonnet';
  const FAILED = 'Before you try again: show me the exact error from the failed step, explain the likely cause in plain English, and tell me your fix.';
  const MAP_IT = 'List the files that matter for this job, one line each on what they do, so I can name them next time.';
  const CLARIFY = 'What I see now: ___. What I want instead: ___. Where: ___. Ask me one question if anything is unclear.';

  /** Up to three {area, text, prompt}, most urgent first. */
  function tips(turn, snap) {
    const out = [];
    const add = (area, text, prompt) => out.push({ area, text, prompt });
    const five = snap?.limits?.fiveHour?.pct ?? 0, week = snap?.limits?.sevenDay?.pct ?? 0, context = snap?.context?.pct ?? 0;
    const heavy = /opus|fable/i.test(snap?.model || '');
    if (snap?.pace?.status === 'run-out') add('Usage', 'At this pace your 5-hour limit runs out before it resets. Save big jobs for after the reset.', WRAP_UP);
    else if (five >= 80) add('Usage', 'Your 5-hour limit is nearly used up. Keep requests small until it resets.', WRAP_UP);
    if (week >= 75) add('Usage', `Your weekly limit is ${Math.round(week)}% used. Skip extra test runs and helpers you don't need.`, FRUGAL);
    if (context >= 70) add('Usage', `This chat's memory is ${Math.round(context)}% full. Type /compact, or /clear before a new topic.`, '/compact');
    if (heavy && (five >= 60 || week >= 60)) add('Model', `You're on ${snap.model}. Type /model and pick Sonnet for everyday work to save your limit.`, SONNET);
    else if (heavy && turn?.endedAt && !turn.files.length && !turn.commands) add('Model', `That request changed no files and ran no commands. For quick questions, Sonnet is lighter than ${snap.model} (/model).`, SONNET);
    if (turn) {
      if (turn.failures >= 2) add('Prompt', `${turn.failures} steps failed. If it keeps happening, paste the exact error and say what you expected.`, FAILED);
      if (turn.lookups >= 8) add('Prompt', 'Claude had to look around a lot. Naming the file, screen or button up front can save that work.', MAP_IT);
      const p = turn.prompt.trim();
      if (p && p.length < 20 && !ANSWER.test(p)) add('Prompt', 'Short requests can leave Claude guessing. Say what you see now and what you want instead.', CLARIFY);
    }
    // One of each kind first, so a pile of usage warnings never hides the model or prompt advice.
    const firsts = out.filter((t, i) => out.findIndex(x => x.area === t.area) === i);
    return [...firsts, ...out.filter(t => !firsts.includes(t))].slice(0, 3);
  }

  const RESTING = new Set(['done', 'waiting', 'idle']);
  const shouldAlert = (before, now) => (now === 'done' || now === 'waiting') && !!before && !RESTING.has(before);

  globalThis.ClaudeGlassCoach = { turnEvent, receipt, tips, shouldAlert };
})();

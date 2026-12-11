// Pure wording for the "where it went" card. Missing data is never shown as zero.
(function () {
  'use strict';
  const ROWS = [
    ['input', 'New input', 'input tokens: text the model had not saved from before'],
    ['output', 'Written by Claude', 'output tokens, thinking included'],
    ['cacheRead', 'Saved context reused', 'cache read tokens: earlier text read again from the cache'],
    ['cacheWrite', 'Saved context stored', 'cache write tokens: text put in the cache for next time'],
    ['helper', 'Helpers', 'every token used by helper agents'],
    ['other', 'Other models', 'tokens used by a second model, such as an advisor'],
    ['calls', 'Model calls', 'how many times a model was asked and finished'],
  ];
  const num = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const measured = turn => !!turn && turn.calls > 0;

  const rows = turn => ROWS.map(([key, label, tip]) => ({ label, tip, value: measured(turn) ? num(turn[key]) : 'not measured' }));
  const line = turn => (measured(turn) ? `${num(turn.calls)} model call${turn.calls === 1 ? '' : 's'} · ${num(turn.output)} written` : 'not measured');

  globalThis.WhereModel = { rows, line, num };
})();

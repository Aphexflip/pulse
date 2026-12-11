// Draws the summary card. All text goes in through textContent.
(function () {
  'use strict';
  const M = globalThis.ClaudeGlassSummary;
  const $ = id => document.getElementById(id);
  let state = null, drawn = 'null';

  const items = (list, texts) => list.replaceChildren(...texts.map(text => Object.assign(document.createElement('li'), { textContent: text })));
  function draw() {
    const v = M.view(state, Date.now());
    const key = JSON.stringify(v);
    if (key === drawn) return;
    const appeared = drawn === 'null';
    drawn = key;
    const card = $('summary');
    card.hidden = !v;
    if (!v) return;
    card.dataset.state = v.state;
    $('sumTodoBox').hidden = $('sumDidBox').hidden = v.state !== 'ready';
    $('sumTodoBox').dataset.clear = v.todo.length ? '' : '1';
    items($('sumTodo'), v.todo.length ? v.todo : ['Nothing. Claude is not asking you for anything.']);
    items($('sumDid'), v.did.length ? v.did : ['Claude listed nothing here.']);
    $('sumNote').hidden = v.state === 'ready';
    $('sumNote').textContent = v.state === 'waiting' ? 'Waiting for Claude’s summary…' : 'No summary this time. Read the end of Claude’s reply in the terminal.';
    $('sumTail').hidden = !v.tail;
    $('sumTail').textContent = v.tail ? 'The reply ended: …' + v.tail : '';
    $('sumWarn').hidden = !v.warning;
    $('sumWarn').textContent = v.warning ? '⚠ ' + v.warning : '';
    $('sumFacts').textContent = v.facts;
    if (appeared) card.scrollTop = 0;
  }
  setInterval(draw, 500); // "waiting" turns into "no summary" on its own

  const feed = (type, value) => { state = M.turnSummary(state, type, value); draw(); };
  globalThis.ClaudeGlassSummaryUI = { event: ev => feed('event', ev), thought: t => feed('thought', t) };
})();

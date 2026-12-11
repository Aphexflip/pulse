// Draws the "where it went" card and the summary card switch. Everything goes in through textContent.
(function () {
  'use strict';
  const W = globalThis.WhereModel;
  const $ = id => document.getElementById(id);
  let io = { send() {}, focus() {} }, drawn = '', summary = null;
  const el = (name, text, props = {}) => Object.assign(document.createElement(name), { textContent: text }, props);

  function meter(msg) {
    const turns = msg?.m?.turns || [];
    const key = JSON.stringify(turns);
    if (key === drawn) return;
    drawn = key;
    $('whereRows').replaceChildren(...W.rows(turns[0]).flatMap(r => [el('dt', r.label, { title: r.tip }), el('dd', r.value, { title: r.tip })]));
    const earlier = turns.slice(1, 6);
    $('whereEarlier').hidden = !earlier.length;
    $('whereList').replaceChildren(...earlier.map((t, i) => el('li', `${i + 1} back: ${W.line(t)}`)));
  }

  function settings(msg) {
    if (!msg?.settings) return;
    summary = msg.settings.summary;
    const button = $('summaryToggle'), locked = !!msg.summaryLocked;
    button.disabled = locked;
    button.textContent = locked ? 'Summary card: off (set on this computer)' : `Summary card: ${summary ? 'On' : 'Off'}`;
    button.setAttribute('aria-pressed', String(!locked && summary));
  }

  function init(hooks) {
    io = { ...io, ...hooks };
    $('summaryToggle').addEventListener('click', () => {
      if (summary === null) return;
      io.send({ t: 'settings', set: { summary: !summary } });
      io.focus();
    });
    meter({ m: { turns: [] } });
    drawn = '';
  }

  globalThis.WhereUI = { init, meter, settings };
})();

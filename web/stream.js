// The stream view. Options in the address: ?compact=1  ?hide=limits  ?bg=clear  ?sound=1
(() => {
  'use strict';
  const q = new URLSearchParams(location.search);
  const meter = ClaudeGlassMeter.create(document.getElementById('host'), { mode: 'stream', hideLimits: q.get('hide') === 'limits', sound: q.get('sound') === '1' });
  if (q.get('compact') === '1') document.querySelector('.meter').classList.add('m-compact');
  if (q.get('bg') === 'clear') document.body.classList.add('clear');

  const token = new URLSearchParams(location.hash.slice(1)).get('k') || ''; // stays in the address for OBS
  const ws = new WebSocket(`ws://${location.host}/`);
  ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', view: 'meter', token }));
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.t === 'meter') meter.update(m); };
  // A restarted dashboard has a new page key but the same stream key, so reload once it answers again. OBS needs no attention.
  // A refused key is different: the page would reload forever, so it says what is wrong and stops.
  ws.onclose = e => {
    const what = StreamModel.onClose(e.code);
    meter.disconnected(what.message);
    if (what.retry) setInterval(() => fetch('/stream', { cache: 'no-store' }).then(r => { if (r.ok) location.reload(); }).catch(() => {}), 3000);
  };
})();

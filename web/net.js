// The Connections card: who the Claude process on this PC is talking to right now. All text via textContent.
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  let map = null;

  function init(opts) { map = (opts && opts.map) || null; }

  function row(c) {
    const li = document.createElement('li');
    if (c.isAnthropic) li.className = 'anth';
    const dot = document.createElement('i'); dot.className = 'dot';
    const name = document.createElement('b'); name.textContent = c.label || c.ip;
    const where = document.createElement('span'); where.className = 'where'; where.textContent = `${c.ip}:${c.port}`;
    const cnt = document.createElement('span'); cnt.className = 'cnt'; cnt.textContent = c.count > 1 ? `×${c.count}` : '';
    li.append(dot, name, where, cnt);
    if (c.isAnthropic) { const why = document.createElement('small'); why.textContent = 'this is where “thinking” goes'; li.append(why); }
    return li;
  }

  function setNet(msg) {
    const list = $('conns'), note = $('connsNote');
    const conns = (msg && Array.isArray(msg.conns)) ? msg.conns : [];
    list.textContent = '';
    if (!conns.length) {
      const li = document.createElement('li'); li.className = 'empty';
      li.textContent = 'No outside connections right now. They appear while Claude talks to the internet.';
      list.append(li);
    } else conns.forEach(c => list.append(row(c)));
    const local = msg && msg.localCount ? msg.localCount : 0;
    note.textContent = local ? `+ ${local} connection${local === 1 ? '' : 's'} inside your own PC (not shown)` : '';
    if (map) map.setCloud(conns.find(c => c.isAnthropic) || null);
  }

  globalThis.ClaudeGlassNetUI = { init, setNet };
})();

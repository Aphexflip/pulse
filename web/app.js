// Pulse page. Every piece of event text goes in through textContent, never innerHTML.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  // The key arrives after the # in the link that opened this window. Keep it for reloads and clear it from the address.
  const fromLink = new URLSearchParams(location.hash.slice(1)).get('k');
  if (fromLink) { sessionStorage.setItem('glass.key', fromLink); history.replaceState(null, '', location.pathname); }
  const token = sessionStorage.getItem('glass.key') || '';
  const conn = $('conn'), termState = $('termState');

  // ---- terminals (one per tab) ----
  const MAX_TABS = 6;
  const tabs = new Map(); // id -> { id, term, fit, el, tabEl, state }
  let current = null;
  // The rest of the page talks to "the terminal"; this is whichever tab is showing.
  const term = { focus() { if (current) current.term.focus(); }, get modes() { return current ? current.term.modes : {}; } };
  const BUSY = new Set(['thinking', 'reading', 'searching', 'editing', 'running', 'web', 'helper', 'tool']);

  function makeTab(id) {
    if (tabs.has(id)) return tabs.get(id);
    const el = document.createElement('div'); el.className = 'tabterm'; el.hidden = true;
    $('terminal').append(el);
    const t = new Terminal({
      fontFamily: '"JetBrains Mono","Cascadia Mono",Consolas,monospace', fontSize: 14, cursorBlink: true, allowProposedApi: true,
      theme: { background: '#07090d', foreground: '#e6dfdc', cursor: '#d9a93a', selectionBackground: '#5b2433' },
    });
    const f = new FitAddon.FitAddon();
    t.loadAddon(f);
    t.open(el);
    // F9 toggles focus mode. Esc is left alone because Claude Code uses it to interrupt. Alt+1..6 switch tabs.
    t.attachCustomKeyEventHandler(e => {
      if (e.key === 'F9') { if (e.type === 'keydown') toggleFocus(); return false; }
      if (e.key === 'F10') { if (e.type === 'keydown') ClaudeGlassMapUI.toggleExpand(); return false; }
      if (e.altKey && /^[1-6]$/.test(e.key)) { if (e.type === 'keydown') { const k = [...tabs.keys()][Number(e.key) - 1]; if (k) showTab(k); } return false; }
      return true;
    });
    t.onData(d => send({ t: 'in', tab: id, d }));
    const tab = { id, term: t, fit: f, el, tabEl: null, state: 'idle', ended: false, closing: false };
    tabs.set(id, tab);
    renderTabs();
    return tab;
  }
  function showTab(id, { tell = true } = {}) {
    const tab = tabs.get(id); if (!tab) return;
    current = tab;
    McpUI.setTab(id);
    for (const x of tabs.values()) x.el.hidden = x !== tab;
    renderTabs();
    try { tab.fit.fit(); } catch { /* not measurable yet */ }
    send({ t: 'resize', tab: id, cols: tab.term.cols, rows: tab.term.rows });
    if (tell) send({ t: 'focus', tab: id });
    tab.term.focus();
  }
  function renderTabs() {
    const bar = $('tabBar'); bar.textContent = '';
    bar.hidden = recorded; // a recording has one tab and nothing to add
    let n = 0;
    for (const x of tabs.values()) {
      n += 1;
      const b = document.createElement('div'); b.className = 'tab'; b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(x === current)); b.dataset.s = x.ended ? 'ended' : x.state;
      const dot = document.createElement('span'); dot.className = 'dot';
      const name = document.createElement('span'); name.textContent = 'Claude ' + n + (x.ended ? ' (ended)' : '');
      b.append(dot, name);
      if (tabs.size > 1 || x.ended) {
        const close = document.createElement('button'); close.className = 'x'; close.type = 'button'; close.textContent = '×'; close.title = 'Close this tab';
        close.addEventListener('click', e => { e.stopPropagation(); closeTab(x.id); });
        b.append(close);
      }
      b.addEventListener('click', () => showTab(x.id));
      x.tabEl = b; bar.append(b);
    }
    const add = document.createElement('button'); add.className = 'add'; add.type = 'button'; add.textContent = '+'; add.title = 'Start another Claude in a new tab';
    add.hidden = tabs.size >= MAX_TABS || recorded;
    add.addEventListener('click', () => { send({ t: 'tab-new', cols: current ? current.term.cols : 100, rows: current ? current.term.rows : 30 }); });
    bar.append(add);
  }
  function closeTab(id) {
    const x = tabs.get(id); if (!x) return;
    if (x.ended) { dropTab(id); return; }
    x.closing = true; send({ t: 'tab-close', tab: id });
  }
  function dropTab(id) {
    const x = tabs.get(id); if (!x) return;
    x.term.dispose(); x.el.remove(); tabs.delete(id);
    if (current === x) { current = null; const next = [...tabs.keys()].at(-1); if (next) showTab(next); }
    renderTabs();
  }
  // The tab's dot follows what Claude is doing in it.
  function tabPhase(p) {
    const x = p && tabs.get(p.tab); if (!x) return;
    x.state = BUSY.has(p.phase) ? 'busy' : p.phase === 'waiting' ? 'waiting' : p.phase === 'done' ? 'done' : 'idle';
    if (x.tabEl && !x.ended) x.tabEl.dataset.s = x.state;
  }

  // ---- flow map ----
  ClaudeGlassMapUI.init({ send: d => send({ t: 'in', d }), focus: () => term.focus() });
  ClaudeGlassLiveUI.init({ map: ClaudeGlassMapUI });
  ClaudeGlassCatUI.init();
  ClaudeGlassNetUI.init({ map: ClaudeGlassMapUI });
  McpUI.init({ send: o => send(o), focus: () => term.focus() });
  // The token instrument. Its buttons hand the keyboard straight back to the terminal.
  const meter = ClaudeGlassMeter.create($('meterHost'), { after: () => term.focus() });
  const mind = ClaudeGlassMindUI, coach = ClaudeGlassCoachUI;
  coach.init({ send: d => send({ t: 'in', d }), focus: () => term.focus() });

  WhereUI.init({ send: o => send(o), focus: () => term.focus() });
  WarnUI.init({
    send: o => send(o), type: d => send({ t: 'in', d }), focus: () => term.focus(),
    bracketed: () => term.modes.bracketedPasteMode, attention: (title, body) => coach.attention(title, body),
  });
  const summary = ClaudeGlassSummaryUI;
  PulseStarUI.init();
  let recorded = false; // recordings never hold reply text, so a replay has no summary to show
  const onThought = t => { mind.thought(t); summary.thought(t); };

  // ---- websocket ----
  // A dropped connection must not end the session: the page asks again with the same key and gets its screen back.
  let ws = null, lastEventId = 0, retry = 0, retryTimer = null, everReady = false, ended = false;
  const send = o => !!ws && ws.readyState === 1 && (ws.send(JSON.stringify(o)), true);
  const banner = $('dropBanner');
  const keyNote = $('keyNote');
  keyNote?.querySelector('.key-x').addEventListener('click', () => { keyNote.hidden = true; });
  const showKeyNote = text => { if (!keyNote) return; keyNote.querySelector('.key-what').textContent = text || ''; keyNote.hidden = !text; };
  function showDropped(on, text) {
    document.body.classList.toggle('dropped', on);
    if (banner) { banner.hidden = !on; if (on && text) banner.querySelector('.drop-what').textContent = text; }
  }
  function connect() {
    clearTimeout(retryTimer);
    ws = new WebSocket(`ws://${location.host}/`);
    const mine = ws;
    mine.onopen = () => { try { current.fit.fit(); } catch { /* not measurable yet */ } mine.send(JSON.stringify({ t: 'hello', token, scope: showAll ? 'all' : 'dock', cols: current.term.cols, rows: current.term.rows })); setConn('on', 'connected'); };
    mine.onclose = e => {
      if (mine !== ws) return;
      meter.disconnected(); mind.disconnected();
      if (e.code === 4401) { setConn('bad', 'locked: open it with the link from the ' + Brand.name + ' window'); termState.textContent = 'locked'; showDropped(true, 'This page has no key. Open the dashboard again with the ' + Brand.name + ' shortcut.'); return; }
      if (ended) { setConn('bad', 'disconnected'); return; }
      setConn('bad', 'reconnecting…');
      termState.textContent = 'connection lost, reconnecting…';
      showDropped(true, everReady
        ? 'The connection to the dashboard dropped. Everything on this page is frozen and out of date. Trying to reconnect…'
        : 'Could not reach the dashboard. If the black window was closed, start ' + Brand.name + ' again.');
      retry += 1;
      retryTimer = setTimeout(connect, Math.min(10000, 500 * 2 ** Math.min(retry, 5)));
    };
    mine.onmessage = e => {
      if (mine !== ws) return;
      handle(JSON.parse(e.data));
    };
  }
  function handle(m) {
    if (m.t === 'out') makeTab(m.tab || 1).term.write(m.d);
    else if (m.t === 'term-resume') { const x = makeTab(m.tab || 1); x.term.reset(); if (m.d) x.term.write(m.d); }
    else if (m.t === 'tabs') {
      const isNew = m.tabs.some(x => !tabs.has(x.id));
      for (const x of m.tabs) makeTab(x.id);
      renderTabs();
      if (isNew || !current) showTab(m.active, { tell: false });
    }
    else if (m.t === 'ready') {
      const again = everReady; everReady = true; retry = 0; showDropped(false);
      WhereUI.settings(m); WarnUI.settings(m); (m.phases || []).forEach(p => { WarnUI.phase(p); tabPhase(p); }); recorded = !!m.recorded; PulseStarUI.setRecorded(recorded); showKeyNote(m.keyNotice); const sv = document.querySelector('a.m-btn[href^="/stream"]'); if (sv) sv.href = '/stream#k=' + m.viewKey; termState.textContent = 'live'; ClaudeGlassMapUI.setStack(m.stack); ClaudeGlassLiveUI.setPhases(m.phases); (m.phases || []).forEach(p => coach.phase(p, { seed: true })); ClaudeGlassNetUI.setNet(m.net);
      // After a reconnect only what the page has not already seen is added.
      (m.replay || []).filter(ev => !again || ev.id > lastEventId).forEach(ev => { lastEventId = Math.max(lastEventId, ev.id || 0); handleEvent(ev, { replay: true }); });
      if (!again) (m.thoughts || []).forEach(onThought);
    }
    else if (m.t === 'backlog') { (m.phases || []).forEach(p => ClaudeGlassLiveUI.setPhase(p)); (m.replay || []).forEach(ev => handleEvent(ev, { replay: true })); }
    else if (m.t === 'thought') onThought(m.item);
    else if (m.t === 'settings') { WhereUI.settings(m); WarnUI.settings(m); }
    else if (m.t === 'warning') WarnUI.warning(m);
    else if (m.t === 'pace') WarnUI.pace(m);
    else if (m.t === 'trial') WarnUI.trial(m);
    else if (m.t === 'stack') ClaudeGlassMapUI.setStack(m.stack);
    else if (m.t === 'phase') { ClaudeGlassLiveUI.setPhase(m.phase); coach.phase(m.phase); WarnUI.phase(m.phase); tabPhase(m.phase); }
    else if (m.t === 'spin') ClaudeGlassLiveUI.onSpin(m.stats);
    else if (m.t === 'net') ClaudeGlassNetUI.setNet(m);
    else if (m.t === 'mcp') McpUI.setState(m);
    else if (m.t === 'mcp-activity') McpUI.activity(m);
    else if (m.t === 'meter') { meter.update(m); mind.usage(m); coach.meter(m); WhereUI.meter(m); }
    else if (m.t === 'event') { lastEventId = Math.max(lastEventId, m.ev?.id || 0); handleEvent(m.ev); }
    else if (m.t === 'exit') {
      const x = tabs.get(m.tab || 1);
      if (m.left > 0) {
        // Only this tab ended; the others carry on.
        if (x && x.closing) dropTab(x.id);
        else if (x) { x.ended = true; x.term.write('\r\n\x1b[2m[this Claude has ended. Close the tab with the x]\x1b[0m'); renderTabs(); }
      } else {
        ended = true; termState.textContent = 'session ended';
        if (x) { x.ended = true; x.term.write('\r\n\x1b[2m[session ended, reload the page to start a new one]\x1b[0m'); renderTabs(); }
        ClaudeGlassLiveUI.onExit(); ClaudeGlassNetUI.setNet(null);
      }
    }
    else if (m.t === 'term-busy') { termState.textContent = 'another window owns the terminal'; current.term.write('Another ' + Brand.name + ' window already has the terminal. The panels on this page still work.\r\n'); }
    else if (m.t === 'term-error') { termState.textContent = 'not started'; current.term.write('\x1b[31m' + m.message + '\x1b[0m\r\n'); }
  }
  showTab(makeTab(1).id, { tell: false });
  connect();
  new ResizeObserver(() => { if (!current) return; try { current.fit.fit(); } catch { /* the terminal box may not be measurable; skip this fit and still send the size */ } send({ t: 'resize', tab: current.id, cols: current.term.cols, rows: current.term.rows }); }).observe($('terminal'));
  function setConn(state, text) { conn.dataset.state = state; conn.textContent = text; }

  // ---- focus mode ----
  const focusBtn = $('focusBtn');
  function toggleFocus() { const on = document.body.classList.toggle('focus'); focusBtn.setAttribute('aria-pressed', String(on)); }
  focusBtn.addEventListener('click', () => { toggleFocus(); term.focus(); });

  // ---- files ----
  const files = new Map(); // path -> {state, ts}
  const RANK = { read: 1, edit: 2, write: 3 };
  function touch(path, state) {
    const cur = files.get(path);
    files.set(path, { state: cur && RANK[cur.state] > RANK[state] ? cur.state : state, ts: Date.now() });
    renderFiles();
  }
  function renderFiles() {
    const list = $('files'); list.textContent = '';
    const rows = [...files.entries()].sort((a, b) => b[1].ts - a[1].ts).slice(0, 40);
    for (const [path, info] of rows) {
      const li = document.createElement('li'); li.dataset.s = info.state; li.title = path;
      if (Date.now() - info.ts < 4000) li.classList.add('fresh');
      const i = path.lastIndexOf('/');
      if (i >= 0) { const d = document.createElement('span'); d.className = 'dir'; d.textContent = path.slice(0, i + 1); li.append(d); }
      const b = document.createElement('span'); b.textContent = path.slice(i + 1); li.append(b);
      list.append(li);
    }
  }
  setInterval(() => { if ([...files.values()].some(f => Date.now() - f.ts < 5000)) renderFiles(); }, 1000);

  // ---- diff ----
  function showDiff(ev) {
    const box = $('diff'); box.textContent = '';
    const h = document.createElement('span'); h.className = 'file'; h.textContent = ev.target; box.append(h);
    for (const line of ev.diff || []) {
      const s = document.createElement('span'); s.className = line.sign === '+' ? 'add' : 'del';
      s.textContent = line.sign + ' ' + line.text; box.append(s);
    }
  }

  // ---- commands ----
  function addCommand(ev) {
    const list = $('cmds'); if (list.querySelector('.empty')) list.textContent = '';
    const li = document.createElement('li');
    const why = document.createElement('b'); why.textContent = ev.text;
    li.append(why, document.createTextNode(ev.target)); list.prepend(li);
    while (list.children.length > 12) list.lastChild.remove();
  }

  // ---- which sessions to show ----
  // Hooks run for every Claude Code session on this computer. By default only the terminal in this window is shown.
  // Panel explanations are hidden to cut clutter. Hovering a heading or an empty card shows them.
  for (const m of document.querySelectorAll('.rail h2 .means, .drawer h2 .means')) m.parentElement.title = m.textContent;
  for (const li of document.querySelectorAll('#coachTips .empty, #conns .empty')) li.title = li.textContent;
  let showAll = false;
  const allBtn = $('allBtn');
  // The server sends other windows' events only after this asks for them.
  allBtn.addEventListener('click', () => { showAll = !showAll; allBtn.setAttribute('aria-pressed', String(showAll)); send({ t: 'scope', scope: showAll ? 'all' : 'dock' }); ClaudeGlassLiveUI.setShowAll(showAll); term.focus(); });

  // ---- one event in, all windows updated ----
  function handleEvent(ev, opts = {}) {
    if (!ev || (!ev.dock && !showAll)) return;
    ClaudeGlassMapUI.handleEvent(ev, opts);
    ClaudeGlassLiveUI.addEvent(ev);
    if (ev.dock && !opts.replay) ClaudeGlassCatUI.event(ev);
    if (!opts.replay) ClaudeGlassSparkUI.event(ev);
    PulseStarUI.event(ev, opts);
    if (ev.cleared && ev.dock && !opts.replay) ClaudeGlassSparkUI.surge();
    if (ev.dock && !opts.replay) coach.event(ev);
    if (ev.dock) { mind.event(ev); if (!recorded) summary.event(ev); } // both are about this window's Claude only, even under All sessions
    if (ev.phase === 'start') {
      if (ev.kind === 'read') touch(ev.target, 'read');
      if (ev.kind === 'edit') { touch(ev.target, 'edit'); showDiff(ev); }
      if (ev.kind === 'write') { touch(ev.target, 'write'); showDiff(ev); }
      if (ev.kind === 'shell') addCommand(ev);
    }
  }
})();

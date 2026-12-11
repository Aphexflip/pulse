// The MCP servers window: a small floating panel that can be moved, resized, collapsed and closed, and remembers
// where it was. It shows the servers of the tab you are looking at. All text goes in through textContent.
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const M = globalThis.McpModel;
  const KEY = 'mcp.window';
  let send = () => false, after = () => {};
  let sessions = new Map(), probe = null, tab = 1, armed = 0, ticker = null;
  const pulses = new Map(); // `${tab}:${key}` -> when its pulse started, so a redraw mid-pulse continues it
  const PULSE_MS = 1500;
  const ui = { query: '', which: 'all' };

  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  const save = patch => { try { localStorage.setItem(KEY, JSON.stringify({ ...load(), ...patch })); } catch { /* private mode: not remembered */ } };

  function place(win, g) {
    // Kept on screen: a window saved on a bigger monitor comes back inside this one.
    const vw = window.innerWidth, vh = window.innerHeight;
    const w = Math.min(Math.max(g.w || 380, 280), vw - 16), h = Math.min(Math.max(g.h || 440, 160), vh - 16);
    const x = Math.min(Math.max(Number.isFinite(g.x) ? g.x : vw - w - 24, 8), vw - w - 8);
    const y = Math.min(Math.max(Number.isFinite(g.y) ? g.y : 64, 8), vh - 48);
    Object.assign(win.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: g.collapsed ? '' : h + 'px' });
  }

  function badge(name) {
    const p = M.provider(name);
    const b = document.createElement('span'); b.className = 'mcp-badge'; b.setAttribute('aria-hidden', 'true');
    if (p) { b.textContent = p.mark; b.style.setProperty('--pc', p.color); }
    else { b.classList.add('generic'); b.append(globalThis.ClaudeGlassIcons ? ClaudeGlassIcons.icon('plug') : document.createTextNode('•')); }
    return b;
  }

  function row(r, now) {
    const [light, word, means] = M.status(r.status);
    const li = document.createElement('li'); li.className = 'mcp-row'; li.dataset.key = r.key; li.dataset.s = r.status;
    const since = now - (pulses.get(`${tab}:${r.key}`) ?? -Infinity);
    if (since < PULSE_MS) { li.classList.add('act'); li.style.setProperty('--act-delay', `-${since}ms`); }
    li.title = means;
    const lamp = document.createElement('i'); lamp.className = 'lamp'; lamp.dataset.l = light; lamp.setAttribute('aria-hidden', 'true');
    const name = document.createElement('b'); name.className = 'mcp-name'; name.textContent = r.name;
    const st = document.createElement('span'); st.className = 'mcp-state'; st.dataset.l = light; st.textContent = word;
    const det = document.createElement('small'); det.className = 'mcp-det'; det.textContent = M.details(r, now);
    li.append(badge(r.name), lamp, name, st, det);
    const err = M.errorLine(r);
    if (err) { const e = document.createElement('small'); e.className = 'mcp-err'; e.textContent = err; li.append(e); }
    const pl = M.probeLine(r, now);
    if (pl) { const p = document.createElement('small'); p.className = 'mcp-probe'; p.textContent = pl; li.append(p); }
    if (r.activityAt) { const a = document.createElement('small'); a.className = 'mcp-used'; a.textContent = `Last used by a tool ${M.ago(r.activityAt, now)} (use is not a health check)`; li.append(a); }
    return li;
  }

  function render() {
    const view = sessions.get(tab) || null, now = Date.now();
    $('mcpCount').textContent = M.count(view);
    $('mcpBtn').querySelector('.lamp').dataset.l = M.overall(view);
    $('mcpBtn').setAttribute('aria-label', `MCP servers: ${view ? view.connected : 0} of ${view ? view.total : 0} connected in this tab`);
    $('mcpTab').textContent = sessions.size > 1 ? `· tab ${tab}` : '';
    const list = $('mcpList'); list.textContent = '';
    const rows = M.filter(view?.servers, ui);
    if (!view || !view.servers.length) { const li = document.createElement('li'); li.className = 'empty'; li.textContent = M.emptyText(view); list.append(li); }
    else if (!rows.length) { const li = document.createElement('li'); li.className = 'empty'; li.textContent = 'No server matches.'; list.append(li); }
    else rows.forEach(r => list.append(row(r, now)));
    $('mcpSum').textContent = view && view.servers.length
      ? `${view.connected} of ${view.total} connected in this session${rows.length !== view.servers.length ? ` · showing ${rows.length}` : ''}${view.reportedAt ? ` · last report ${M.ago(view.reportedAt, now)}` : ''}`
      : '';
    const pb = $('mcpProbe');
    pb.disabled = !probe || !probe.allowed || probe.running;
    pb.textContent = probe?.running ? 'Checking…' : armed > now ? 'Click again to run the check' : 'Run separate check';
    $('mcpProbeNote').textContent = probe && !probe.allowed ? 'Not available while replaying a recording.'
      : M.probeProblem(probe) || (probe?.at ? `Last separate check ${M.ago(probe.at, now)}.` : '');
  }

  function open(on, { focus = true } = {}) {
    const win = $('mcpWin');
    win.hidden = !on; $('mcpBtn').setAttribute('aria-expanded', String(on)); save({ open: on });
    clearInterval(ticker); ticker = null;
    if (on) { place(win, load()); render(); ticker = setInterval(render, 15_000); if (focus) $('mcpSearch').focus(); }
    else if (focus) after();
  }

  function collapse(on) {
    const win = $('mcpWin');
    win.classList.toggle('collapsed', on); $('mcpBody').hidden = on;
    $('mcpCollapse').setAttribute('aria-expanded', String(!on)); $('mcpCollapse').textContent = on ? '+' : '–';
    $('mcpCollapse').title = on ? 'Expand' : 'Collapse';
    save({ collapsed: on }); place(win, load());
  }

  function drag(win, head) {
    head.addEventListener('pointerdown', e => {
      if (e.button !== 0 || e.target.closest('button')) return;
      const r = win.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
      head.setPointerCapture(e.pointerId); win.classList.add('moving');
      const move = ev => place(win, { ...load(), x: ev.clientX - dx, y: ev.clientY - dy, w: r.width, h: win.offsetHeight });
      const up = () => {
        head.removeEventListener('pointermove', move); head.removeEventListener('pointerup', up); win.classList.remove('moving');
        const b = win.getBoundingClientRect(); save({ x: Math.round(b.left), y: Math.round(b.top) });
      };
      head.addEventListener('pointermove', move); head.addEventListener('pointerup', up);
    });
    // Size changes from the resize corner are remembered too.
    if (globalThis.ResizeObserver) new ResizeObserver(() => { if (win.hidden || win.classList.contains('collapsed')) return; save({ w: Math.round(win.offsetWidth), h: Math.round(win.offsetHeight) }); }).observe(win);
  }

  function init(opts = {}) {
    send = opts.send || send; after = opts.focus || after;
    const win = $('mcpWin');
    $('mcpBtn').addEventListener('click', () => open(win.hidden));
    $('mcpClose').addEventListener('click', () => open(false));
    $('mcpCollapse').addEventListener('click', () => collapse(!win.classList.contains('collapsed')));
    $('mcpRefresh').addEventListener('click', () => { send({ t: 'mcp-refresh' }); });
    $('mcpSearch').addEventListener('input', e => { ui.query = e.target.value; render(); });
    $('mcpFilter').addEventListener('change', e => { ui.which = e.target.value; render(); });
    // The check starts every configured server briefly, so it takes two clicks and never runs by itself.
    $('mcpProbe').addEventListener('click', () => {
      if (armed > Date.now()) { armed = 0; send({ t: 'mcp-probe' }); }
      else { armed = Date.now() + 4000; setTimeout(render, 4100); }
      render();
    });
    win.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); open(false); } });
    drag(win, $('mcpHead'));
    window.addEventListener('resize', () => { if (!win.hidden) place(win, load()); });
    const g = load();
    if (g.collapsed) collapse(true);
    if (g.open) open(true, { focus: false });
    render();
  }

  function setState(m) {
    sessions = new Map((m.sessions || []).map(v => [v.tab, v]));
    probe = m.probe || null;
    render();
  }
  function setTab(id) { tab = id; render(); }
  // A tool on that server just started: a short pulse on its row. It says "used", never "healthy".
  function activity(m) {
    const v = sessions.get(m.tab); const r = v?.servers.find(x => x.key === m.key);
    if (r) r.activityAt = m.at;
    pulses.set(`${m.tab}:${m.key}`, Date.now());
    if (pulses.size > 200) pulses.delete(pulses.keys().next().value);
    if (m.tab !== tab) return;
    render();
    setTimeout(() => { const li = document.querySelector(`#mcpList li[data-key="${CSS.escape(m.key)}"]`); if (li && Date.now() - (pulses.get(`${tab}:${m.key}`) ?? 0) >= PULSE_MS) li.classList.remove('act'); }, PULSE_MS + 50);
  }

  globalThis.McpUI = { init, setState, setTab, activity, open };
})();

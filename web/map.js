// Flow Map drawing. All text goes in through textContent. Packets come only from real events (see map-model.js).
(function () {
  'use strict';
  const M = globalThis.ClaudeGlassMap;
  const MAX_CONCURRENT = 4, MAX_STACK = 4;
  const $ = id => document.getElementById(id);
  const clip = (s, n) => (String(s).length > n ? String(s).slice(0, n - 1) + '…' : String(s));

  // Where each orb sits, as a fraction of the map (fixed: nothing to drag). The area above You is kept clear for the pop-up bubble.
  const NODES = {
    claude: { p: [0.5, 0.5], r: 56, lb: 'Claude' },
    you: { p: [0.1, 0.5], r: 32, lb: 'You' },
    cloud: { p: [0.58, 0.15], r: 34, lb: 'Anthropic', sub: 'the model, online' },
    helper: { p: [0.2, 0.74], r: 26, lb: 'Helper', dim: true },
    files: { p: [0.76, 0.52], r: 34, lb: 'Files' },
    term: { p: [0.88, 0.76], r: 34, lb: 'Terminal' },
    web: { p: [0.5, 0.8], r: 32, lb: 'Web' },
  };
  const STACK_SPOTS = [[0.8, 0.26], [0.94, 0.4], [0.66, 0.78], [0.36, 0.66]];
  const LINKS = [['you', 'claude'], ['claude', 'files'], ['claude', 'term'], ['claude', 'web'], ['claude', 'helper'], ['claude', 'cloud']];

  let ui = { send() {}, focus() {} };
  let scene = null;
  const stackIds = [];
  let steps = 0, fails = 0, active = 0;
  let queue = [];
  let awaiting = false; // Claude is waiting for the user: never type into that

  function build() {
    scene = globalThis.ReactorUI.create($('reactor'), { electricity: () => electricity() });
    for (const [key, n] of Object.entries(NODES)) scene.addNode(key, n);
    for (const [a, b] of LINKS) scene.link(a, b);
    scene.start();
  }

  function fly(p) { return scene ? scene.trip(p) : Promise.resolve(); }

  const electricity = () => globalThis.ClaudeGlassSparkUI?.intensity() || 'normal';

  function pump() {
    while (active < MAX_CONCURRENT && queue.length) {
      const p = queue.shift(); active++;
      fly(p).finally(() => { active--; pump(); });
    }
  }
  function enqueue(packets) {
    for (const p of packets) scene?.counts.add(p); // counted as they happen, even while the map is folded away
    queue = M.enqueueBounded(queue, packets);
    pump();
  }

  function setState(s, text) { const c = $('mapState'); c.dataset.s = s; c.textContent = text; }
  function counts() { $('mapSteps').textContent = steps; $('mapFails').textContent = fails; }
  // The pop-up bubble: always in the same place (above You), says what Claude is doing and why it matters, and
  // stays until the next step. Failures, questions and the finish stand out in red, amber and green.
  const POP = {
    read: ['Reading a file', 'blue', 'files', 'Its text goes into my memory for this chat.'],
    search: ['Looking around', 'blue', 'files', 'Searching costs little, but the results join my memory.'],
    edit: ['Changing a file', 'gold', 'files', 'This is the kind of change you may want to review.'],
    write: ['Writing a file', 'gold', 'files', 'A new file is being created.'],
    shell: ['Running a command', 'crimson', 'term', 'Commands run on your computer.'],
    web: ['Using the web', 'blue', 'web', 'Pages I read here join my memory.'],
    agent: ['Handing off to a helper', 'gold', 'helper', 'A helper has its own memory and its own cost.'],
    plan: ['Planning', 'purple', 'claude', 'Deciding the next steps.'],
    tool: ['Using a tool', 'blue', 'claude', ''],
  };
  function popUp(ev) {
    const el = $('mapPop'); if (!el) return;
    let spec = null, text = '';
    const say = t => (globalThis.ClaudeGlassMindModel ? globalThis.ClaudeGlassMindModel.firstPerson(t) : t);
    if (ev.failed && ev.phase === 'end') { spec = ['Something failed', 'red', 'claude', 'I will read the error and try again. Repeated failures cost tokens.']; text = 'That step failed: ' + (ev.target || ev.tool || 'a tool') + '.'; }
    else if (ev.kind === 'done') { spec = ['Finished', 'green', 'you', 'Your turn.']; text = "I'm finished."; }
    else if (ev.kind === 'notify') { spec = ['I need you', 'amber', 'you', 'I am waiting for your answer in the terminal.']; text = say(ev.text); }
    else if (ev.phase === 'start' && POP[ev.kind]) { spec = POP[ev.kind]; text = say(ev.why || ev.text); }
    if (!spec) return; // endings and quiet events leave the current bubble in place
    const [title, color, node, why] = spec;
    el.dataset.c = color; el.hidden = false;
    el.querySelector('b').textContent = title;
    el.querySelector('p').textContent = text;
    el.querySelector('small').textContent = why;
    el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop');
    scene?.point(node, M.COLORS[color] || M.COLORS.blue, { x: el.offsetLeft + 44, y: el.offsetTop + el.offsetHeight });
  }
  function clearPop() { const el = $('mapPop'); if (el) el.hidden = true; scene?.point(null); }

  function caption(ev) {
    const c = $('mapCap'); c.textContent = '';
    c.append(document.createTextNode(ev.text || ''));
    if (ev.failed && ev.error) { const s = document.createElement('small'); s.textContent = ev.error; c.append(s); }
  }

  // "Type it" types into the terminal. If Claude is waiting on a permission question, those keystrokes could answer it.
  function syncTypeButton() {
    const b = $('alertType');
    b.disabled = awaiting;
    b.title = awaiting ? 'Claude is waiting for you to answer something in the terminal first.' : '';
  }

  function showAlert(ev) {
    $('alertTitle').textContent = ev.text;
    $('alertNudge').textContent = ev.nudge;
    $('mapAlert').hidden = false;
    $('mapAlert').dataset.nudge = ev.nudge;
    scene?.mark('claude', M.COLORS.red);
    syncTypeButton();
    setState('stuck', 'Stuck');
  }
  function hideAlert() { $('mapAlert').hidden = true; scene?.mark('claude', null); }

  function handleEvent(ev, opts = {}) {
    if (!ev) return;
    const wasAwaiting = awaiting;
    awaiting = M.awaitingInput(awaiting, ev);
    if (awaiting !== wasAwaiting) syncTypeButton();
    if (ev.kind === 'prompt') { clearPop(); steps = 0; fails = 0; counts(); scene?.counts.reset(); hideAlert(); setState('working', 'Working'); }
    if (ev.kind === 'stuck') { showAlert(ev); caption(ev); return; }
    if (ev.phase === 'start' && ev.kind !== 'prompt' && ev.kind !== 'session') { steps++; counts(); }
    if (ev.failed) { fails++; counts(); }
    if (ev.kind === 'done') { setState('done', 'Done'); hideAlert(); }
    caption(ev); popUp(ev);
    if (!opts.replay) enqueue(M.eventToPackets(ev));
  }

  function setStack(list) {
    if (!scene) return;
    for (const key of stackIds.splice(0)) { scene.unlink(key); scene.removeNode(key); }
    (list || []).slice(0, MAX_STACK).forEach((s, i) => {
      const key = 'stack:' + s.id;
      scene.addNode(key, { p: STACK_SPOTS[i % STACK_SPOTS.length], r: 22, lb: s.label });
      scene.link('files', key);
      stackIds.push(key);
    });
  }

  // ---- live phase: a heartbeat on the busy nodes, animated links, and a stream of dots from the model ----
  const PHASE_COLOR = { thinking: '#b48cff', reading: '#5aa9ff', searching: '#5aa9ff', editing: '#d9a93a', running: '#e0243f', web: '#5aa9ff', helper: '#d9a93a', tool: '#5aa9ff', waiting: '#ffb020' };
  const PHASE_NODE = { thinking: 'cloud', reading: 'files', searching: 'files', editing: 'files', running: 'term', web: 'web', helper: 'helper' };
  let phaseName = 'idle', streamTimer = 0, streamRate = 0;

  const INWARD = new Set(['thinking', 'reading', 'searching', 'web']); // these bring something to Claude

  function setPhase(p) {
    phaseName = p ? p.phase : 'idle';
    setStreamRate(0);
    if (!scene) return;
    scene.beats({});
    const color = PHASE_COLOR[phaseName];
    if (!color) return;
    if (phaseName === 'waiting') { scene.beats({ you: color }); scene.hold('claude', 'you', color); return; }
    const target = PHASE_NODE[phaseName];
    scene.beats(target ? { claude: color, [target]: color } : { claude: color });
    if (target) scene.hold(...(INWARD.has(phaseName) ? [target, 'claude'] : ['claude', target]), color);
    else scene.release();
  }

  // Dots flow from the model to Claude at the real token rate. Flat tokens (rate 0) means no dots at all.
  function setStreamRate(perSec) {
    if (phaseName !== 'thinking' || !(perSec > 0)) perSec = 0;
    if (perSec === streamRate && (streamTimer || !perSec)) return;
    clearInterval(streamTimer); streamTimer = 0; streamRate = perSec;
    if (perSec) streamTimer = setInterval(() => { if (!document.hidden) scene?.dot(); }, 1000 / perSec);
  }

  // The Anthropic orb shows the real address the terminal is connected to, or its default words when there is none.
  const CLOUD_SUB = 'the model, online';
  const HELP = 'The orb that is working glows and grows. The bubble above You says what Claude is doing.';
  function setCloud(c) {
    const node = scene?.nodes.cloud; if (!node) return;
    node.sub = c ? clip(c.label || c.ip, 24) : CLOUD_SUB;
    $('reactor').title = c ? `${HELP} Anthropic is connected at ${c.ip}:${c.port} (${c.count} connection${c.count === 1 ? '' : 's'}).` : HELP;
  }

  function toggleExpand() {
    const on = $('drawer').classList.toggle('expanded');
    $('mapExpand').setAttribute('aria-pressed', String(on));
    $('mapExpand').textContent = on ? 'Shrink' : 'Expand';
  }

  function init(hooks) {
    ui = { ...ui, ...hooks };
    build();
    $('mapExpand').addEventListener('click', toggleExpand);
    $('mapHide').addEventListener('click', () => {
      const on = $('drawer').classList.toggle('collapsed');
      $('mapHide').textContent = on ? 'Show' : 'Hide';
    });
    $('alertType').addEventListener('click', () => { ui.send($('mapAlert').dataset.nudge || ''); hideAlert(); setState('working', 'Working'); ui.focus(); });
    $('alertDismiss').addEventListener('click', () => { hideAlert(); setState('working', 'Working'); });
  }

  globalThis.ClaudeGlassMapUI = { init, handleEvent, setStack, toggleExpand, setPhase, setStreamRate, setCloud };
})();

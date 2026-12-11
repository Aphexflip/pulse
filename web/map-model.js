// Pure logic for the Flow Map: which packet (if any) a narrated event should send, and how to keep a burst
// of events readable. No DOM here, so it runs in the page and in tests.
(function () {
  'use strict';
  const COLORS = { gold: '#d9a93a', blue: '#5aa9ff', crimson: '#e0243f', red: '#ff4d5e', green: '#5fbf7a', amber: '#ffb020', purple: '#b48cff' };
  const ICONS = { cloudflare: 'cloud', database: 'database', 'github-actions': 'tool' }; // names from icons.js

  // kind -> [node the work happens at, color of the trip out]
  const WORK = {
    read: ['files', COLORS.blue], search: ['files', COLORS.blue],
    edit: ['files', COLORS.gold], write: ['files', COLORS.gold],
    shell: ['term', COLORS.crimson], web: ['web', COLORS.blue], agent: ['helper', COLORS.gold],
  };
  const BACK_COLOR = { shell: COLORS.green }; // a command that succeeds comes back green; the rest come back as they went

  function eventToPackets(ev) {
    if (!ev || typeof ev !== 'object') return [];
    const label = ev.target ? String(ev.target) : '';
    if (ev.kind === 'prompt') return [{ from: 'you', to: 'claude', color: COLORS.gold, label: '' }];
    if (ev.kind === 'done') return [{ from: 'claude', to: 'you', color: COLORS.green, label: '' }];
    if (ev.kind === 'notify') return [{ from: 'claude', to: 'you', color: COLORS.amber, label: '' }];
    const work = WORK[ev.kind];
    if (!work) return [];
    const [node, out] = work;
    if (ev.phase === 'start') return [{ from: 'claude', to: node, color: out, label }];
    if (ev.phase === 'end') {
      // Edits and writes were already drawn on the way out; only their failures come back.
      if (!ev.failed && !ev.interrupted && (ev.kind === 'edit' || ev.kind === 'write')) return [];
      // A command the user stopped is not a failure: it comes back gold.
      const color = ev.interrupted ? COLORS.gold : ev.failed ? COLORS.red : (BACK_COLOR[ev.kind] || out);
      return [{ from: node, to: 'claude', color, label }];
    }
    return [];
  }

  // Adds packets to a bounded queue, one event at a time as they really arrive. When it is full the OLDEST ordinary
  // packets are folded into a single running "+N more" summary at the front. Failures (red) and the packet that
  // hands the turn back to you are never dropped, so the latest news always gets drawn.
  function enqueueBounded(queue, incoming, max = 12) {
    let dropped = 0;
    const items = [];
    for (const p of queue) { if (p.summary) dropped += p.count; else items.push(p); }
    items.push(...incoming);
    const precious = p => p.color === COLORS.red || p.to === 'you';
    while (items.length + (dropped ? 1 : 0) > max) {
      const i = items.findIndex(p => !precious(p));
      if (i < 0) break;
      items.splice(i, 1); dropped++;
    }
    if (dropped) items.unshift({ from: 'claude', to: 'claude', color: COLORS.blue, label: `+${dropped} more`, summary: true, count: dropped });
    return items;
  }

  // True while Claude is waiting for the user to answer something (a notification with no activity since).
  function awaitingInput(prev, ev) {
    if (!ev) return prev;
    if (ev.kind === 'notify') return true;
    if (ev.kind === 'prompt' || ev.kind === 'done') return false;
    if (ev.phase === 'start' && WORK[ev.kind]) return false;
    return prev;
  }

  const stackIcon = id => ICONS[id] || 'box';

  globalThis.ClaudeGlassMap = { COLORS, eventToPackets, enqueueBounded, awaitingInput, stackIcon };
})();

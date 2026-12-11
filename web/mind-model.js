// Pure wording and ordering for the thinking panel and the usage card. No DOM, so it runs in the page and in tests.
(function () {
  'use strict';
  const MAX_LINES = 12; // the panel keeps the newest twelve bubbles; older ones drop off the bottom

  /** Newest first by when it happened: a summary read from disk can arrive after a later action. */
  function addItem(list, item) {
    if (!item || list.some(i => i.key === item.key)) return list;
    const at = list.findIndex(i => i.at <= item.at);
    const next = list.slice();
    next.splice(at < 0 ? next.length : at, 0, item);
    return next.slice(0, MAX_LINES);
  }

  // The panel shows plain text, so the reply's markdown marks and blank lines would only be noise.
  const plain = s => s.replace(/\*\*|`/g, '').replace(/^#+ /gm, '').replace(/\n\s*\n/g, '\n');
  // A reply that was only a summary has no other words: the summary card shows it.
  const fromThought = t => (t.text ? { key: 't' + t.key, tag: t.kind === 'thought' ? 'THINKING' : 'SAYS', kind: t.kind === 'thought' ? 'think' : 'says', text: plain(t.text), at: t.at } : null);

  // ---- first person: the panel is Claude talking you through what it is doing ----
  // Claude's own reason for a command arrives as an order ("Run the tests"); say it as what is being done.
  const GERUND = { run: 'running', find: 'finding', check: 'checking', read: 'reading', list: 'listing', install: 'installing', build: 'building', test: 'testing', search: 'searching', fix: 'fixing', create: 'creating', update: 'updating', delete: 'deleting', show: 'showing', look: 'looking', get: 'getting', open: 'opening', add: 'adding', remove: 'removing', count: 'counting', write: 'writing', print: 'printing', start: 'starting', stop: 'stopping', commit: 'committing', push: 'pushing', pull: 'pulling', compile: 'compiling', lint: 'linting', format: 'formatting', verify: 'verifying', inspect: 'inspecting', view: 'viewing', make: 'making', move: 'moving', copy: 'copying', rename: 'renaming', clone: 'cloning', launch: 'launching', restart: 'restarting', kill: 'stopping', download: 'downloading', fetch: 'fetching', diff: 'comparing', scan: 'scanning', confirm: 'confirming', validate: 'validating', save: 'saving', load: 'loading', locate: 'locating', display: 'showing', evaluate: 'evaluating', explore: 'exploring', examine: 'examining', analyze: 'analyzing', generate: 'generating', apply: 'applying', clear: 'clearing', clean: 'cleaning', wait: 'waiting', sleep: 'waiting', count_: 'counting' };
  function firstPerson(text) {
    const t = String(text ?? '').trim().replace(/\.$/, '');
    if (!t) return '';
    let m;
    if ((m = /^Now (.+)$/.exec(t))) return `I'm ${m[1]}.`;
    if ((m = /^(Reading|Changing|Writing|Searching|Looking|Handing|Planning|Using|Updating|Running|Checking)\b(.*)$/.exec(t))) return `I'm ${m[1].toLowerCase()}${m[2]}.`;
    if ((m = /^Claude needs your (permission to|attention|approval)(.*)$/i.exec(t))) return m[1].toLowerCase() === 'permission to' ? `I need your OK to${m[2]}.` : 'I need your attention. Please look at the terminal.';
    if ((m = /^Claude is (.+)$/.exec(t))) return `I'm ${m[1]}.`;
    if ((m = /^Claude (.+)$/.exec(t))) return `I ${m[1]}.`;
    if ((m = /^([A-Z][a-z]+)\b(.*)$/.exec(t)) && GERUND[m[1].toLowerCase()]) return `I'm ${GERUND[m[1].toLowerCase()]}${m[2]}.`;
    return /[.?!]$/.test(t) ? t : t + '.';
  }

  /** The instant lines, from hooks: what is starting, a failure, a question for the user, or that it is finished.
   *  The user's own prompt is not shown: this panel is Claude talking, not a conversation. */
  function fromEvent(ev) {
    if (!ev || ev.kind === 'session' || ev.kind === 'prompt') return null;
    const key = 'e' + ev.id;
    if (ev.failed && ev.phase === 'end') return { key, tag: 'FAILED', kind: 'fail', text: `That step failed: ${ev.target || ev.tool || 'a tool'}.`, at: ev.ts };
    if (ev.kind === 'done') return { key, tag: 'DONE', kind: 'done', text: "I'm finished. It's your turn.", at: ev.ts };
    if (ev.phase !== 'start') return null;
    if (ev.kind === 'notify') return { key, tag: 'ASKING', kind: 'ask', text: firstPerson(ev.text), at: ev.ts };
    const item = { key, tag: 'DOING', kind: ev.kind, text: firstPerson(ev.why || ev.text), at: ev.ts };
    if (ev.kind === 'shell' && ev.target) item.sub = String(ev.target).slice(0, 80);
    return item;
  }

  /** A summary only arrives when its stretch ends. Until then the newest line is old news, so say what is happening. */
  const pendingThought = (phase, newest) => phase?.phase === 'thinking' && (!newest || newest.tag === 'YOU' || newest.at <= phase.since);

  function left(ms) {
    if (!(ms > 0)) return '';
    const s = Math.floor(ms / 1000), d = Math.floor(s / 86400), h = Math.floor(s / 3600) % 24, m = Math.floor(s / 60) % 60;
    if (d) return `${d}d ${h}h`;
    if (h) return `${h}h ${m}m`;
    return `${m}m ${String(s % 60).padStart(2, '0')}s`;
  }

  function windowView(w, now) {
    if (!w) return null;
    const reset = w.resetsAt ? w.resetsAt * 1000 : null;
    if (reset && now >= reset) return { pct: null, main: 'Window has reset. Waiting for a new reading.', reset: '' };
    const pct = Math.min(100, Math.round(w.pct));
    return { pct, main: `${pct}% used · ${100 - pct}% left`, reset: reset ? 'resets in ' + left(reset - now) : '' };
  }

  function paceView(p, now) {
    if (!p || p.status === 'stale') return null;
    if (p.status === 'collecting') return { level: 'quiet', text: 'Pace: not enough readings yet.' };
    if (p.status === 'full') return { level: 'warn', text: 'You have reached this limit.' };
    if (p.status === 'flat') return { level: 'good', text: 'Pace: no measurable change lately.' };
    const rate = `About ${p.perHour}% per hour (estimate).`;
    if (p.status === 'on-track') return { level: 'good', text: `${rate} On track to last until the reset.` };
    const when = left(p.runsOutAt - now);
    return { level: 'warn', text: `${rate} At this pace you run out ${when ? 'in about ' + when : 'any moment'}, before the reset.` };
  }

  function usageView(snap, now) {
    const five = windowView(snap?.limits?.fiveHour, now), week = windowView(snap?.limits?.sevenDay, now);
    if (!five && !week) return { five: null, week: null, pace: null, fresh: '', note: snap?.limitsNote || 'No usage reading yet.' };
    const age = snap.limitsAt ? Math.max(0, Math.floor((now - snap.limitsAt) / 1000)) : null;
    const ago = age === null ? '' : age < 60 ? `${age}s ago` : age < 3600 ? `${Math.floor(age / 60)}m ago` : `${Math.floor(age / 3600)}h ago`;
    return { five, week, pace: five && five.pct !== null ? paceView(snap.pace, now) : null, fresh: ago && `Reading received ${ago}`, note: '' };
  }

  globalThis.ClaudeGlassMindModel = { MAX_LINES, addItem, fromThought, fromEvent, firstPerson, pendingThought, left, usageView };
})();

// Pure logic for the live banner and the card log. No DOM, so it runs in the page and in tests.
(function () {
  'use strict';
  const MAX_CARDS = 40;
  const GROUP_MS = 3000;        // reads this close together become one "Reading N files" card
  const STALL_MS = 20000;       // no new tokens for this long while the model is thinking
  const BADGE = { read: 'READ', search: 'SEARCH', edit: 'EDIT', write: 'EDIT', shell: 'RUN', web: 'WEB', agent: 'HELPER', prompt: 'YOU', notify: 'ASK', done: 'DONE', tool: 'TOOL' };
  const TOOL_KINDS = new Set(['read', 'search', 'edit', 'write', 'shell', 'web', 'agent', 'tool']);
  const COLOR = { idle: 'dim', thinking: 'violet', reading: 'blue', searching: 'blue', editing: 'gold', running: 'crimson', web: 'blue', helper: 'gold', tool: 'blue', waiting: 'amber', done: 'green' };
  const IDLE = { phase: 'idle', title: 'Idle', icon: '😴', waitFor: 'Your next prompt.', doing: 'Nothing. Claude is idle.', means: 'Claude is resting and waiting for you to type something', since: null };
  // What each card badge means, in plain words.
  const KIND_MEANS = {
    read: 'opening a file so Claude can learn from it', search: 'looking for text or files in your project',
    edit: 'changing a file on your PC', write: 'creating or replacing a file on your PC', shell: 'running a command on your PC',
    web: 'using the internet', agent: 'a second Claude doing a small job', tool: 'an extra tool Claude is using',
    prompt: 'your message to Claude', notify: 'Claude needs you to answer something', done: 'Claude finished this job',
  };
  let seq = 0;
  const str = v => String(v ?? '');

  function diffStat(diff) {
    let added = 0, removed = 0;
    for (const l of Array.isArray(diff) ? diff : []) { if (l && l.sign === '+') added++; else if (l && l.sign === '-') removed++; }
    return { added, removed };
  }

  function newCard(kind, ev, now, state) {
    return {
      id: 'c' + (++seq), kind, badge: BADGE[kind] || 'TOOL', means: KIND_MEANS[kind] || '', title: str(ev.text), detail: str(ev.target), state, bad: state === 'bad',
      startedAt: now, endedAt: state === 'running' || state === 'ask' ? null : now,
      stat: (kind === 'edit' || kind === 'write') && ev.diff ? diffStat(ev.diff) : null,
      count: 1, toolUseId: str(ev.toolUseId), ids: ev.toolUseId ? [str(ev.toolUseId)] : [], lastAt: now,
    };
  }

  /** Folds one narrated event into the card list (newest first, at most MAX_CARDS). */
  function applyEvent(cards, ev, now) {
    if (!ev || typeof ev !== 'object' || !ev.kind) return cards;
    // A helper-stop carries no tool id, so it cannot say WHICH helper finished. The Task tool's own end event does.
    if (ev.kind === 'agent' && ev.phase === 'end' && !ev.toolUseId) return cards;
    let list = cards.slice();
    const finishAsks = () => { list = list.map(c => (c.state === 'ask' ? { ...c, state: 'ok', endedAt: now } : c)); };
    // A tool that never reported an end (denied, interrupted) is closed when the turn moves on.
    const closeRunning = () => { list = list.map(c => (c.state === 'running' ? { ...c, state: 'stopped', endedAt: now, ids: [] } : c)); };

    if (ev.kind === 'prompt') { finishAsks(); closeRunning(); list.unshift(newCard('prompt', ev, now, 'ok')); }
    else if (ev.kind === 'done') { finishAsks(); closeRunning(); list.unshift(newCard('done', ev, now, 'ok')); }
    else if (ev.kind === 'notify') list.unshift(newCard('notify', ev, now, 'ask'));
    else if (TOOL_KINDS.has(ev.kind) && ev.phase === 'start') {
      finishAsks();
      const top = list[0];
      if (ev.kind === 'read' && top && top.kind === 'read' && top.state !== 'bad' && now - top.lastAt <= GROUP_MS) {
        const count = top.count + 1;
        list[0] = { ...top, count, detail: str(ev.target), title: `Reading ${count} files`, state: 'running', endedAt: null, ids: [...top.ids, str(ev.toolUseId)], lastAt: now };
      } else list.unshift(newCard(ev.kind, ev, now, 'running'));
    } else if (TOOL_KINDS.has(ev.kind) && ev.phase === 'end') {
      finishAsks(); // a tool ending means the user answered whatever was asked
      const id = str(ev.toolUseId);
      const i = id ? list.findIndex(c => c.ids.includes(id)) : list.findIndex(c => c.kind === ev.kind && c.state === 'running');
      const failed = !!ev.failed && !ev.interrupted;
      if (i < 0) list.unshift(newCard(ev.kind, ev, now, ev.interrupted ? 'stopped' : failed ? 'bad' : 'ok'));
      else {
        const c = list[i];
        const ids = c.ids.filter(x => x !== id);
        const bad = c.bad || failed;                              // one failed read in a group makes the whole card failed
        const pending = ids.length > 0;                            // reads in a group may still be in flight
        const state = pending ? 'running' : bad ? 'bad' : ev.interrupted ? 'stopped' : 'ok';
        const group = c.kind === 'read' && c.count > 1;
        list[i] = {
          ...c, ids, bad, state, endedAt: pending ? null : now, lastAt: now,
          detail: failed && ev.error ? str(ev.error) : c.detail,
          title: pending ? c.title : (group ? `Read ${c.count} files${bad ? ' (some failed)' : ''}` : (ev.text ? str(ev.text) : c.title)),
        };
      }
    } else return cards;
    return list.slice(0, MAX_CARDS);
  }

  const fmt = n => (n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k' : String(n));

  /**
   * What the NOW banner shows. Never empty: no phase means Idle.
   * While the model is thinking it is split into exact stages:
   *   sent      the request has gone out and no word has come back yet
   *   streaming the reply is arriving (the token count is rising)
   *   quiet     nothing new has arrived for a long time
   * `extra.rate` is tokens per second, if the page knows it.
   */
  const CLOCK = { done: 'since Claude finished', waiting: 'waiting for you', idle: 'since idle' };

  function banner(phase, spin, now, extra = {}) {
    const p = phase || IDLE;
    const clock = p.since == null ? 0 : Math.max(0, (now - p.since) / 1000);
    let sub = '', stalled = false, stage = null, stageLabel = '', waitFor = p.waitFor;
    if (p.phase === 'thinking' && p.since != null) {
      // Token numbers belong to the dock's own terminal and must not leak in from an earlier turn.
      const live = spin && p.dock !== false && spin.at >= p.since - 500;
      const fromPrompt = p.detail === 'prompt';
      if (live && spin.tokens != null) {
        // Tokens stand still while a tool runs, so count the quiet only from when thinking began.
        const quietFrom = Math.max(spin.tokensChangedAt || 0, p.since);
        if (spin.tokensChangedAt && now - quietFrom >= STALL_MS) {
          const quiet = Math.floor((now - quietFrom) / 1000);
          stalled = true; stage = 'quiet'; stageLabel = 'Stalled · nothing arriving';
          waitFor = `Anthropic's servers: nothing new has arrived for ${quiet}s.`;
          sub = `No new tokens for ${quiet}s. Possibly network or overload.`;
        } else {
          stage = 'streaming'; stageLabel = 'Step 2 of 2 · reply arriving';
          waitFor = "Anthropic's model, to finish writing its reply.";
          sub = `↓ ${fmt(spin.tokens)} tokens received`;
          if (extra.rate > 0) sub += `, about ${Math.round(extra.rate)} per second`;
          if (spin.firstTokenAt > 0 && spin.firstTokenAt >= p.since) sub += `. First word took ${((spin.firstTokenAt - p.since) / 1000).toFixed(1)}s`;
        }
      } else {
        stage = 'sent'; stageLabel = 'Step 1 of 2 · waiting for the first word';
        waitFor = fromPrompt ? "Anthropic's servers, to start writing the reply (the first word)." : "Anthropic's servers, to read the tool result and decide the next step.";
        sub = `${fromPrompt ? 'Your message was sent' : 'The tool result was sent'} ${Math.floor(clock)}s ago. No reply yet.`;
      }
    }
    return { title: p.title, icon: p.icon, colorKey: COLOR[p.phase] || 'dim', waitFor, doing: p.doing, means: p.means || '', clock, clockLabel: p.since == null ? '' : CLOCK[p.phase] || 'in this step', sub, stalled, stage, stageLabel };
  }

  /** Tokens per second between two spinner samples; 0 when flat, going backwards or unknown. */
  function tokenRate(prev, cur) {
    if (!prev || !cur || prev.tokens == null || cur.tokens == null) return 0;
    const dt = (cur.at - prev.at) / 1000;
    if (!(dt > 0)) return 0;
    const rate = (cur.tokens - prev.tokens) / dt;
    return rate > 0 ? rate : 0;
  }

  const dotsFor = rate => (rate > 0 ? Math.min(8, Math.max(1, Math.ceil(rate / 10))) : 0);

  /** How many dots per second to stream from the model node: follows the real token rate, 0 when tokens are flat. */
  function dotsPerSecond(prev, cur) {
    const rate = tokenRate(prev, cur);
    return dotsFor(rate);
  }

  /** Which session's phase to show: visible ones only, the most recently updated wins, ties go to the later phase. */
  function choosePhase(entries, showAll) {
    let best = null;
    for (const e of entries || []) {
      const p = e && e.phase;
      if (!p || !(p.dock || showAll)) continue;
      if (!best || e.seen > best.seen || (e.seen === best.seen && (p.since || 0) > (best.phase.since || 0))) best = e;
    }
    return best ? best.phase : null;
  }

  globalThis.ClaudeGlassLive = { applyEvent, diffStat, banner, dotsPerSecond, dotsFor, tokenRate, choosePhase, STALL_MS };
})();

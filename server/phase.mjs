// Works out, per Claude Code session, what is happening right now and what it is waiting for.
// The copy for every phase lives in one table (COPY) so wording can change in one place.
const q = s => String(s || '');

const COPY = {
  idle: { title: 'Idle', icon: '😴', waitFor: 'Your next prompt.', doing: () => 'Nothing. Claude is idle.' },
  thinking: { title: 'The model is thinking', icon: '🧠', waitFor: "Anthropic's model, to write its reply.",
    doing: () => 'Reading your request and what it has gathered, then streaming an answer back.' },
  reading: { title: 'Claude is reading your files', icon: '🧐', waitFor: 'Your PC, to open the file.', doing: d => `Copying ${q(d)} into Claude's working memory.` },
  searching: { title: 'Claude is searching your project', icon: '🔍', waitFor: 'Your PC, to scan the files.', doing: d => `Looking for ${q(d)}.` },
  editing: { title: 'Claude is changing your code', icon: '✍️', waitFor: 'Your PC, to save the edit.', doing: d => `Writing ${q(d)}.` },
  running: { title: 'Running a command', icon: '🏃', waitFor: 'The command, running on your PC.', doing: d => `Your computer is running ${q(d)}. Claude cannot continue until it finishes.` },
  web: { title: 'Claude is using the web', icon: '🌐', waitFor: 'The website, to answer.', doing: d => `Fetching ${q(d)}.` },
  helper: { title: 'A helper is working', icon: '🧑‍🤝‍🧑', waitFor: 'The helper, a second Claude doing a sub-task.', doing: d => `Working on: ${q(d)}.` },
  tool: { title: 'A tool is running', icon: '🛠️', waitFor: 'The tool, which may run on your PC or online.', doing: d => `Running ${q(d)}.` },
  waiting: { title: 'Waiting for YOU', icon: '✋', waitFor: 'You, to answer a question in the terminal.', doing: d => `${(q(d) || 'Claude needs your attention').replace(/[.!?]*$/, '.')} Nothing happens until you answer.` },
  done: { title: 'Done. Your turn.', icon: '😸', waitFor: 'You.', doing: () => 'Claude finished and is waiting for your next prompt.' },
};

// A plain-English meaning for each title, shown in parentheses next to it so nobody has to guess what it is.
const MEANS = {
  idle: 'Claude is resting and waiting for you to type something',
  thinking: "Anthropic's AI is working out its reply. The spinner word is just decoration",
  reading: 'Claude is copying files into its memory so it understands your project',
  searching: 'Claude is looking through your project for a word or a file name',
  editing: 'Claude is saving changes to a file on your PC',
  running: 'your computer is running a command that Claude asked for',
  web: 'Claude is looking something up on the internet',
  helper: 'Claude gave a small job to a second Claude, called a helper',
  tool: 'Claude is using an extra tool, like Notion or a skill',
  waiting: 'Claude stopped to ask you something and will not go on until you answer',
  done: 'Claude finished this job and is waiting for your next message',
};

const TOOL_PHASE = { read: 'reading', search: 'searching', edit: 'editing', write: 'editing', shell: 'running', web: 'web', agent: 'helper', tool: 'tool' };

function make(session, dock, phase, detail, since) {
  const c = COPY[phase];
  return { session, dock, phase, title: c.title, icon: c.icon, waitFor: c.waitFor, doing: c.doing(detail), means: MEANS[phase], detail: q(detail), since };
}

export class PhaseTracker {
  // session -> {open: [{id, kind, target}], current: Phase|null}. Every Claude Code window on the PC has an entry, so
  // only the most recently active MAX_SESSIONS are kept.
  static MAX_SESSIONS = 200;
  constructor() { this.sessions = new Map(); }

  /** @returns {null|Phase} the new phase, only when the phase or its detail changed */
  feed(ev) {
    if (!ev || typeof ev !== 'object') return null;
    const key = ev.session || '';
    const st = this.sessions.get(key) || { open: [], current: null };
    const ts = Number.isFinite(ev.ts) ? ev.ts : Date.now();
    let next;
    if (ev.kind === 'prompt') { st.open = []; next = ['thinking', 'prompt']; }
    else if (ev.kind === 'done') { st.open = []; next = ['done', '']; }
    else if (ev.kind === 'session') { st.open = []; next = ['idle', '']; }
    else if (ev.kind === 'notify') {
      // The idle reminder after a finished turn is a nudge, not a question.
      if (/waiting for your input/i.test(q(ev.text)) && st.current && ['done', 'idle'].includes(st.current.phase)) return null;
      if (st.current && st.current.phase !== 'waiting') st.prior = [st.current.phase, st.current.detail];
      next = ['waiting', ev.text || ''];
    }
    else if (TOOL_PHASE[ev.kind] && ev.phase === 'start') { st.open.push({ id: ev.toolUseId || '', kind: ev.kind, target: ev.target || '' }); next = this.#top(st); }
    else if (TOOL_PHASE[ev.kind] && ev.phase === 'end') {
      // A helper-stop carries no tool id, so it cannot say WHICH helper finished. The Task tool's own end event does.
      if (ev.kind === 'agent' && !ev.toolUseId) return null;
      let i = ev.toolUseId ? st.open.findIndex(t => t.id === ev.toolUseId) : -1;
      if (i < 0) for (let j = st.open.length - 1; j >= 0; j--) if (st.open[j].kind === ev.kind) { i = j; break; }
      if (i >= 0) st.open.splice(i, 1);
      // Nothing matched: a helper finishing late, or an event from before the hooks were installed. After the turn
      // is over (or while we wait on the user) that must not reopen it.
      else if (st.current && ['done', 'idle', 'waiting', 'thinking'].includes(st.current.phase)) return null;
      next = this.#top(st);
    } else return null;
    this.sessions.delete(key); this.sessions.set(key, st); // most recent last
    while (this.sessions.size > PhaseTracker.MAX_SESSIONS) this.sessions.delete(this.sessions.keys().next().value);
    return this.#set(st, key, ev.dock === true, next, ts);
  }

  /** The user typed in the dock terminal, so a permission question has been answered. */
  clearWaiting() {
    const out = [];
    for (const [key, st] of this.sessions) {
      if (st.current?.dock && st.current.phase === 'waiting') {
        // Back to what was happening before the question, never to a made-up "thinking".
        const back = st.open.length ? this.#top(st) : (st.prior || ['thinking', 'result']);
        const p = this.#set(st, key, true, back, Date.now());
        if (p) out.push(p);
      }
    }
    return out;
  }

  all() { return [...this.sessions.values()].map(s => s.current).filter(Boolean); }

  // With no tool open, the model is working on a tool's result. (After a prompt, detail is 'prompt' instead.)
  #top(st) { const t = st.open[st.open.length - 1]; return t ? [TOOL_PHASE[t.kind], t.target] : ['thinking', 'result']; }

  #set(st, key, dock, [phase, detail], since) {
    if (st.current && st.current.phase === phase && st.current.detail === q(detail)) return null;
    st.current = make(key, dock, phase, detail, since);
    return st.current;
  }
}

/** Did the user's keystrokes answer a question? Only Enter, a number or a lone Esc do. Arrow keys, focus reports and letters do not. */
export function isAnswer(d) {
  if (typeof d !== 'string' || !d) return false;
  if (d === '\x1b') return true;
  return /[\r\n]/.test(d) || /^[1-9]$/.test(d);
}

// Spots loops from the narrated event stream: the same command failing again and again, one file rewritten
// over and over while commands keep failing, or the user asking for the same thing repeatedly.
// Counts are per session. Things the user did themselves (an interrupted command) never count.
const NUDGES = {
  command: 'Run just that command and paste me the exact error.',
  file: 'Stop and tell me what the file should do, in one sentence.',
  prompt: 'Tell me what you see on screen right now, not what you expect.',
};
const MAX_KEYS = 500;
const SIMILAR = 0.8;
const HISTORY = 6;
const MIN_PROMPT_WORDS = 4;   // "continue" / "yes" repeat legitimately
const FILE_RULE_MIN_FAILS = 2; // editing a file 4 times is routine; editing it 4 times while commands keep failing is a loop

const words = text => new Set(String(text || '').replace(/^you asked:/i, '').toLowerCase().match(/[a-z0-9]+/g) || []);
function similarity(a, b) {
  if (!a.size || !b.size) return 0;
  let both = 0; for (const w of a) if (b.has(w)) both++;
  return both / (a.size + b.size - both);
}
function prune(map) { if (map.size > MAX_KEYS) map.delete(map.keys().next().value); }
function dropSession(map, session) { for (const k of [...map.keys()]) if (k.startsWith(`${session}|`)) map.delete(k); }

export class StuckDetector {
  constructor(limits = {}) {
    this.limits = { commandFails: 3, fileEdits: 4, promptRepeats: 3, ...limits };
    this.cmd = new Map();      // session|command -> {n, fired}
    this.files = new Map();    // session|prompt|file -> {n, fired, target}
    this.fails = new Map();    // session|prompt -> failed-command count
    this.prompts = new Map();  // session -> Set[] (recent prompts)
  }

  /** How many times this request will have been asked if it is sent now, once that is enough to flag it; else 0. Changes nothing. */
  wouldRepeat(session, text) {
    const now = words(text);
    if (now.size < MIN_PROMPT_WORDS) return 0;
    const similar = (this.prompts.get(session || '') || []).filter(p => similarity(p, now) >= SIMILAR).length + 1;
    return similar >= this.limits.promptRepeats ? similar : 0;
  }

  /** @returns {null|{kind:'stuck',rule:string,phase:'start',text:string,nudge:string,target:string,session:string}} */
  feed(ev) {
    if (!ev || typeof ev !== 'object' || ev.interrupted) return null;
    const session = ev.session || '';
    const alert = (rule, text, target) => ({ kind: 'stuck', rule, phase: 'start', text, nudge: NUDGES[rule], target, session });

    if (ev.kind === 'shell' && ev.phase === 'end') {
      const key = `${session}|${ev.target}`;
      if (!ev.failed) { this.cmd.delete(key); return null; }
      const pk = `${session}|${ev.promptId || ''}`;
      this.fails.set(pk, (this.fails.get(pk) || 0) + 1); prune(this.fails);
      const rec = this.cmd.get(key) || { n: 0, fired: false };
      rec.n++; this.cmd.set(key, rec); prune(this.cmd);
      if (rec.n >= this.limits.commandFails && !rec.fired) { rec.fired = true; return alert('command', `The same command failed ${rec.n} times: ${ev.target}`, ev.target); }
      return this.#fileLoop(session, ev.promptId || '', alert);
    }

    if ((ev.kind === 'edit' || ev.kind === 'write') && ev.phase === 'start') {
      const key = `${session}|${ev.promptId || ''}|${ev.target}`;
      const rec = this.files.get(key) || { n: 0, fired: false, target: ev.target };
      rec.n++; this.files.set(key, rec); prune(this.files);
      return this.#fileLoop(session, ev.promptId || '', alert);
    }

    if (ev.kind === 'prompt' && ev.phase === 'start') {
      dropSession(this.files, session); dropSession(this.fails, session); // a new request starts a fresh count
      const now = words(ev.text);
      if (now.size < MIN_PROMPT_WORDS) return null;
      const past = this.prompts.get(session) || [];
      const similar = past.filter(p => similarity(p, now) >= SIMILAR).length + 1;
      past.push(now); while (past.length > HISTORY) past.shift();
      this.prompts.set(session, past); prune(this.prompts);
      if (similar >= this.limits.promptRepeats) { this.prompts.set(session, []); return alert('prompt', `You have asked for this ${similar} times`, ''); }
      return null;
    }
    return null;
  }

  // One file edited many times for one request while commands keep failing.
  #fileLoop(session, promptId, alert) {
    if ((this.fails.get(`${session}|${promptId}`) || 0) < FILE_RULE_MIN_FAILS) return null;
    const prefix = `${session}|${promptId}|`;
    for (const [key, rec] of this.files) {
      if (key.startsWith(prefix) && rec.n >= this.limits.fileEdits && !rec.fired) {
        rec.fired = true;
        return alert('file', `${rec.target} has been changed ${rec.n} times while commands keep failing`, rec.target);
      }
    }
    return null;
  }
}

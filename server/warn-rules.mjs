// The red-warning rules. Pure: no files, no network, no clock of its own. A warning needs evidence that can be
// checked; anything that cannot be trusted stays quiet.
export const LIMITS = {
  memoryRed: 80, limitRed: 90, worsePoints: 10, maxPct: 99, loopFails: 3, freshSlackMs: 5000,
  urgentMs: 3_600_000, paceMaxAgeMs: 600_000, tipMemory: 50,
};

export const WRAP_UP = 'Finish only the smallest working step, save it, list what is left in a few lines, and stop.';
const FAILED = 'Before you try again: show me the exact error from the failed step, explain the likely cause in plain English, and tell me your fix.';
const REPEAT = 'What I see on screen now: ___. What I want instead: ___.';
const NAMES = { fiveHour: '5-hour', sevenDay: 'weekly' };

// A command, or a short answer to Claude's question: never held and never warned about.
const SHORT_REPLY = /^(y|n|yes|no|yep|ok|okay|sure|go|continue|do it|thanks)[.!\s]*$/i;

// A reading counts only if it arrived after the last model call and after the last /clear or /compact.
function fresh(at, reading) {
  if (!Number.isFinite(at)) return false;
  if (Number.isFinite(reading.lastRequestAt) && at < reading.lastRequestAt - LIMITS.freshSlackMs) return false;
  return !Number.isFinite(reading.memoryResetAt) || at > reading.memoryResetAt;
}

/** Each measured warning as {key, pct|null}. null means there is no reading that can be trusted. */
function measured(reading, now) {
  const out = [{ key: 'memory', pct: fresh(reading.contextAt, reading) ? reading.context?.pct ?? null : null }];
  for (const window of Object.keys(NAMES)) {
    const l = reading.limits?.[window];
    const open = l && !(Number.isFinite(l.resetsAt) && now >= l.resetsAt * 1000);
    out.push({ key: `limit:${window}`, pct: open && fresh(reading.limitsAt, reading) ? l.pct : null });
  }
  return out;
}

/** Keys whose reading is missing or stale: not proof that the problem has gone. */
export const unknownKeys = (reading, now) => measured(reading, now).filter(m => m.pct === null).map(m => m.key);

/** What would warn about the request being sent, in order of importance. */
export function sendWarnings({ prompt, reading, repeat = 0, now }) {
  const text = String(prompt ?? '').trim();
  if (!text || text.startsWith('/') || SHORT_REPLY.test(text)) return [];
  const out = [];
  for (const { key, pct } of measured(reading, now)) {
    if (pct === null) continue;
    if (key === 'memory') {
      if (pct >= LIMITS.memoryRed) out.push({ rule: 'memory', key, level: pct, why: `This chat's memory is ${Math.round(pct)}% full.`, fix: { label: 'Put /clear in the box', text: '/clear' } });
    } else if (pct >= LIMITS.limitRed) {
      out.push({ rule: 'limit', key, level: pct, why: `Your ${NAMES[key.slice('limit:'.length)]} limit is ${Math.round(pct)}% used.`, fix: { label: 'Put a wrap-up request in the box', text: WRAP_UP } });
    }
  }
  if (repeat > 0) out.push({ rule: 'repeat', key: 'repeat', level: repeat, why: `You have asked for this ${repeat} times.`, fix: { label: 'Put a template in the box', text: REPEAT } });
  return out;
}

/** The part of an error that stays the same from run to run. Times are removed; other numbers are kept. */
export function errorSignature(text) {
  return String(text ?? '').toLowerCase()
    .replace(/\d{4}-\d\d-\d\d(?:[t ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:z|[+-]\d\d:?\d\d)?)?/g, '')
    .replace(/\b\d{1,2}:\d\d:\d\d(?:\.\d+)?\b/g, '')
    .replace(/\bduration(?:_ms)?\s*[:=]?\s*\d+(?:\.\d+)?/g, '')
    .replace(/\b\d+(?:\.\d+)?\s?(?:ms|s|secs?|seconds?|mins?|minutes?)\b/g, '')
    .replace(/\b0x[0-9a-f]+\b/g, '')
    .replace(/\s+/g, ' ').trim();
}

const MAX_KEYS = 500;

/** The same command failing the same way again and again with no file edit by Claude in between. */
export class LoopWatch {
  runs = new Map(); // session|command -> {signature, count}

  feed(ev) {
    if (!ev || ev.interrupted || ev.phase !== 'end') return null;
    const session = ev.session || '';
    if (ev.kind === 'edit' || ev.kind === 'write') {
      if (!ev.failed) for (const key of [...this.runs.keys()]) if (key.startsWith(`${session}|`)) this.runs.delete(key);
      return null;
    }
    if (ev.kind !== 'shell') return null;
    const key = `${session}|${ev.target}`;
    const signature = ev.errorSig ?? errorSignature(ev.error);
    // With no error text there is no way to tell whether it failed the same way.
    if (!ev.failed || !signature) { this.runs.delete(key); return null; }
    const old = this.runs.get(key);
    const run = { signature, count: old?.signature === signature ? old.count + 1 : 1 };
    this.runs.set(key, run);
    if (this.runs.size > MAX_KEYS) this.runs.delete(this.runs.keys().next().value);
    if (run.count % LIMITS.loopFails !== 0) return null;
    return { rule: 'loop', key: `loop:${key}`, level: run.count, why: `The same command failed the same way ${run.count} times, with no file edits by Claude in between.`, fix: { label: 'Put that request in the box', text: FAILED } };
  }
}

/** Problems the user has waved through. They stay quiet until they get worse or go away. */
export class QuietList {
  dismissed = new Map(); // key -> level

  allows(w) {
    const was = this.dismissed.get(w.key);
    if (was === undefined || w.rule === 'repeat') return true; // the repeat rule starts its own count again
    if (w.rule === 'loop') return w.level >= was + LIMITS.loopFails || w.level === LIMITS.loopFails;
    return w.level >= was + LIMITS.worsePoints || (w.level >= LIMITS.maxPct && was < LIMITS.maxPct);
  }

  dismiss(w) {
    this.dismissed.delete(w.key); this.dismissed.set(w.key, w.level);
    if (this.dismissed.size > MAX_KEYS) this.dismissed.delete(this.dismissed.keys().next().value);
  }

  /** `activeKeys`: still firing, or unknown. Anything else measured has cleared, so it may warn again. */
  settle(activeKeys) {
    for (const key of [...this.dismissed.keys()]) if (!key.startsWith('loop:') && !activeKeys.includes(key)) this.dismissed.delete(key);
  }
}

// How urgent the 5-hour pace is, and how to slow down. Pure: every call is given the time. The pace is an
// estimate, so it never counts as proof for a full-screen warning.
import { LIMITS } from './warn-rules.mjs';

const HOUR = 3_600_000;
const NEW_WINDOW_MS = 60_000;
const RANK = { calm: 0, watch: 1, urgent: 2 };

export class PaceWatch {
  latest = null; // {pace, resetsAt (ms), t}
  close = 0;     // readings in a row that were close to running out
  last = 0;      // the rank last read

  /** One fresh limit reading, with the pace worked out from it. `resetsAt` is in seconds. */
  reading(pace, resetsAt, t) {
    const reset = Number.isFinite(resetsAt) ? resetsAt * 1000 : null;
    if (this.latest && Math.abs((reset ?? 0) - (this.latest.resetsAt ?? 0)) > NEW_WINDOW_MS) { this.close = 0; this.last = 0; }
    const near = pace?.status === 'run-out' && pace.runsOutAt - t < LIMITS.urgentMs;
    this.close = near ? this.close + 1 : 0;
    this.latest = { pace, resetsAt: reset, t };
  }

  /** {level, gapMs, targetPerHour, announce}. `announce` is true when the level has just gone up. */
  read(pct, now) {
    const { pace, resetsAt, t } = this.latest || {};
    let level = 'calm';
    if (pace?.status === 'run-out' && resetsAt && now < resetsAt) {
      level = this.close >= 2 && now - t <= LIMITS.paceMaxAgeMs ? 'urgent' : 'watch';
    }
    const announce = RANK[level] > this.last;
    this.last = RANK[level];
    if (level === 'calm') return { level, gapMs: null, targetPerHour: null, announce };
    return { level, gapMs: resetsAt - pace.runsOutAt, targetPerHour: Math.floor((100 - pct) / ((resetsAt - now) / HOUR)), announce };
  }
}

const GENERAL = [
  { text: 'Put related changes in one clear request.', why: 'General tip.' },
  { text: 'Ask for short replies.', why: 'General tip.' },
  { text: 'Save big jobs for after the reset.', why: 'General tip.' },
];

/** At most three ways to slow down. Tips backed by a reading come first; general ones only fill the gap. */
export function slowDownTips({ memoryPct = null, model = null, helperRecent = false, summaryOn = false } = {}) {
  const tips = [];
  const add = tip => tips.push({ general: false, ...tip });
  if (memoryPct !== null && memoryPct >= LIMITS.tipMemory) add({ text: 'Starting a new topic? Clear the chat first.', why: `Chat memory is ${Math.round(memoryPct)}% full.`, insert: '/clear' });
  if (/opus|fable/i.test(model || '')) add({ text: 'Use a lighter model for everyday work. Hard tasks may come out worse.', why: `${model} is in use.`, insert: '/model sonnet' });
  if (helperRecent) add({ text: 'Ask for no helpers unless they are needed.', why: 'Helpers did work in your recent requests.', insert: 'Use no helpers unless I ask for them.' });
  if (summaryOn) add({ text: 'Turn the summary card off.', why: 'It uses extra tokens. The amount is not measured.', action: 'summary-off' });
  for (const tip of GENERAL) tips.push({ ...tip, general: true });
  return tips.slice(0, 3);
}

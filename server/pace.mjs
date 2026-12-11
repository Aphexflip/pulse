// How fast the 5-hour limit is being used, from the percentages Claude Code sends. Pure: every call takes the time.
const HOUR = 3_600_000;
const MIN_SPAN = 5 * 60_000;   // shorter than this, one step of a whole-number percentage looks like a sprint
const MIN_RISE = 2;            // percentage points
const FLAT_SPAN = 15 * 60_000; // this long with no rise is worth calling steady

export class PaceTracker {
  samples = [];      // [{t, pct}] one per change, all from the same window
  resetsAt = null;   // ms

  add({ pct, resetsAt }, t) {
    const reset = resetsAt ? resetsAt * 1000 : null;
    const last = this.samples.at(-1);
    if (last && (pct < last.pct || Math.abs((reset ?? 0) - (this.resetsAt ?? 0)) > 60_000)) this.samples = [];
    this.resetsAt = reset;
    if (this.samples.at(-1)?.pct !== pct) this.samples.push({ t, pct });
    // Keep one sample from before the last hour: it is where the hour started.
    while (this.samples.length > 1 && this.samples[1].t <= t - HOUR) this.samples.shift();
  }

  /** {status: 'collecting'|'flat'|'on-track'|'run-out'|'full'|'stale', perHour, runsOutAt} or null. */
  read(t) {
    const last = this.samples.at(-1);
    if (!last) return null;
    const out = (status, perHour = null, runsOutAt = null) => ({ status, perHour, runsOutAt });
    if (this.resetsAt && t >= this.resetsAt) return out('stale');
    if (last.pct >= 100) return out('full');
    // The level at the start of the last hour, or the first reading if there is less than an hour of them.
    let base = this.samples[0];
    for (const s of this.samples) if (s.t <= t - HOUR) base = s;
    const from = Math.max(base.t, t - HOUR), span = t - from, rise = last.pct - base.pct;
    if (rise === 0) return span >= FLAT_SPAN ? out('flat', 0) : out('collecting');
    if (span < MIN_SPAN || rise < MIN_RISE) return out('collecting');
    const perMs = rise / span;
    const runsOutAt = Math.round(t + (100 - last.pct) / perMs);
    const perHour = Math.round(perMs * HOUR);
    return this.resetsAt && runsOutAt < this.resetsAt ? out('run-out', perHour, runsOutAt) : out('on-track', perHour);
  }
}

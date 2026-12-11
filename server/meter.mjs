// The token activity instrument's one source of truth. Pure: every method takes the time, nothing reads a clock,
// so live use, replay (in recorded time, whatever the playback speed) and tests all give the same readings.
//
// Two kinds of number, never mixed:
//   live     from Claude Code's own on-screen token counter. Claude Code's approximation, so an ESTIMATE.
//   measured from the usage block Claude Code writes to its transcript when a request finishes. EXACT.
// Anything that cannot be read is null, never 0.

import { PaceTracker } from './pace.mjs';
import { TurnLedger } from './turns.mjs';

export const STEP_MS = 250;      // one scope point
export const HISTORY_MS = 60_000;
const WINDOW_MS = 2000;          // the rate is the slope over about this long
const COARSE_WINDOW_MS = 3000;   // longer once the counter only moves in 100s ("1.1k")
const MIN_SPAN_MS = 400;
const PEAK_SPAN_MS = 1000;       // the peak needs at least this much evidence
const HOLD_MS = 900;             // how long a rate is held while waiting for the next counter step
const QUIET_MS = 3000;           // no movement this long: the burst is over
const LOST_MS = 8000;            // thinking this long with no readable counter: telemetry is lost
// Claude Code sometimes snaps its counter forward (seen for real: +550 in 117 ms, +500 as a request closed).
// Those tokens are real but when they were produced is unknown, so they never count as speed.
const JUMP_TOKENS = 250;
const JUMP_RATE = 600;

const TOOL_PHASES = new Set(['reading', 'searching', 'editing', 'web', 'helper', 'tool']);
const FIELDS = ['input', 'output', 'cacheRead', 'cacheWrite', 'otherInput', 'otherOutput'];
const count = v => (Number.isFinite(v) && v >= 0 ? Math.round(v) : 0);
// Request ids are remembered to merge repeats of one request. Past this many the oldest are forgotten; the session
// totals are running sums, so forgetting an id never changes them.
export const MAX_REQUESTS = 5000;

/** What the gauge's state lamp shows. */
export function deriveState({ source, phase, status, rate, sinceChange }) {
  if (!source) return 'unavailable';
  if (phase === 'waiting') return 'input';
  const resting = phase === 'done' || phase === 'idle' || !phase;
  if (rate > 0 && (phase === 'thinking' || !phase || (!resting && sinceChange <= 800))) return 'generating';
  if (phase === 'running') return 'command';
  if (TOOL_PHASES.has(phase)) return 'tool';
  if (phase === 'thinking') return status === 'lost' || status === 'off' ? 'unavailable' : 'waiting-model';
  return status === 'off' ? 'unavailable' : 'idle';
}

export class TokenMeter {
  constructor() {
    this.source = null;          // 'terminal' | 'replay' | null
    this.noTokens = false;
    this.phase = null;
    this.phaseSince = 0;
    this.limits = null;
    this.model = null;           // the model's display name
    this.limitsAt = null;        // when the last plan reading arrived
    this.pace = new PaceTracker();
    this.context = null;
    this.requests = new Map();   // message id -> measured usage (the newest MAX_REQUESTS)
    this.totals = null;          // running session sums
    this.lastId = null;
    this.ledger = new TurnLedger();
    this.lastRequestAt = null;   // when the newest main model call happened
    this.contextAt = null;       // when the context reading arrived
    this.memoryResetAt = null;   // the last /clear or /compact
    this.markers = [];           // [{t, output, helper}] finished requests, for the scope
    this.points = [];            // [[t, rate|null, state]]
    this.nextPoint = null;
    this.#resetLive();
  }

  #resetLive() {
    this.prev = null;            // previous counter value
    this.prevAt = 0;
    this.seenAt = null;          // last time a counter value was readable
    this.changes = [];           // accepted increases: {t, cum, dv, start}
    this.cum = 0;
    this.turn = null;
    this.turnCorrected = 0;
    this.peak = null;
    this.activeTokens = 0;
    this.activeMs = 0;
  }

  setSource(source, t, { noTokens = false } = {}) {
    this.advance(t);
    if (source && source !== this.source) { this.#resetLive(); this.phase = null; }
    if (!source) { this.changes = []; this.prev = null; this.phase = null; }
    this.source = source || null;
    this.noTokens = !!noTokens;
  }

  setPhase(phase, t, { newTurn = false } = {}) {
    this.advance(t);
    if (newTurn) { this.turn = null; this.turnCorrected = 0; this.prev = null; this.changes = []; }
    if (phase === 'done' || phase === 'idle') this.changes = [];
    if (phase !== this.phase || newTurn) this.phaseSince = t;
    this.phase = phase || null;
  }

  /** One reading of the on-screen counter. `tokens` is null when the status line shows no number. */
  sample(tokens, t) {
    if (!this.source) return;
    this.advance(t);
    if (!Number.isFinite(tokens)) { this.prev = null; return; }
    this.seenAt = t;
    const prev = this.prev, dt = t - this.prevAt;
    if (prev !== null && tokens === prev) return;
    this.prev = tokens; this.prevAt = t; this.turn = tokens;
    if (prev === null || tokens < prev) {
      // A baseline: where the counter stands, not how fast it moves. It anchors the next increase.
      this.changes = [{ t, cum: this.cum, dv: 0, start: true }];
      return;
    }
    const dv = tokens - prev;
    if (dv >= JUMP_TOKENS && (dv / Math.max(1, dt)) * 1000 > JUMP_RATE) { this.turnCorrected += dv; return; }
    this.cum += dv;
    const last = this.changes.at(-1);
    const joined = last && t - last.t <= QUIET_MS;
    if (joined && t > last.t) { this.activeTokens += dv; this.activeMs += t - last.t; }
    if (!joined) this.changes = [];
    this.changes.push({ t, cum: this.cum, dv, start: !joined });
    while (this.changes.length > 2 && t - this.changes[1].t > COARSE_WINDOW_MS) this.changes.shift();
    const w = this.#window();
    if (w && w.span >= PEAK_SPAN_MS) this.peak = Math.max(this.peak ?? 0, Math.round(w.rate));
  }

  #window() {
    const list = this.changes, last = list.at(-1);
    if (!last || list.length < 2) return null;
    const width = last.dv >= 100 ? COARSE_WINDOW_MS : WINDOW_MS;
    let i = list.length - 2;
    while (i > 0 && (last.t - list[i - 1].t <= width || last.t - list[i].t < MIN_SPAN_MS)) i--;
    const span = last.t - list[i].t;
    return { span, steps: list.length - 1 - i, rate: ((last.cum - list[i].cum) / Math.max(MIN_SPAN_MS, span)) * 1000 };
  }

  #rateAt(t) {
    if (this.phase === 'done' || this.phase === 'idle') return 0;
    const w = this.#window(), last = this.changes.at(-1);
    if (!w || !last) return 0;
    const quiet = Math.max(0, t - last.t);
    if (quiet >= QUIET_MS) return 0;
    const hold = Math.min(QUIET_MS - 500, Math.max(HOLD_MS, (1.6 * w.span) / w.steps));
    return quiet <= hold ? w.rate : w.rate * ((QUIET_MS - quiet) / (QUIET_MS - hold));
  }

  #status(t) {
    if (!this.source) return { status: 'off', reason: 'No terminal is running in this window.' };
    if (this.noTokens) return { status: 'off', reason: 'This recording has no token data.' };
    if (this.phase === 'thinking' && t - Math.max(this.seenAt ?? 0, this.phaseSince) > LOST_MS) {
      return { status: 'lost', reason: "Claude's on-screen token counter can't be read right now." };
    }
    if (this.seenAt === null) return { status: 'none-yet', reason: 'No reading yet. It starts with the first reply.' };
    return { status: 'ok', reason: '' };
  }

  #read(t) {
    const { status, reason } = this.#status(t);
    const raw = status === 'ok' ? Math.round(this.#rateAt(t)) : 0;
    const lastChange = this.changes.at(-1);
    const state = deriveState({ source: this.source, phase: this.phase, status, rate: raw, sinceChange: lastChange ? t - lastChange.t : Infinity });
    return { status, reason, rate: status === 'ok' ? raw : null, state };
  }

  /** A finished request's measured usage. Repeats of one message id replace it (largest value wins). */
  turnStart(t) { this.ledger.start(t); }
  memoryReset(t) { this.memoryResetAt = t; }

  /** `at` is when the call happened; without one (a recording) the arrival time is used. */
  request(rec, t, { marker = true, at = null } = {}) {
    if (!rec || typeof rec.id !== 'string') return;
    const when = Number.isFinite(at) ? at : t;
    this.ledger.add(rec, when);
    if (!rec.helper) this.lastRequestAt = Math.max(this.lastRequestAt ?? 0, when);
    const old = this.requests.get(rec.id);
    const next = { helper: !!rec.helper };
    for (const f of FIELDS) next[f] = Math.max(count(rec[f]), old?.[f] ?? 0);
    this.requests.set(rec.id, next);
    const s = (this.totals ||= { requests: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, helperOutput: 0, otherInput: 0, otherOutput: 0 });
    if (!old) s.requests += 1;
    for (const f of FIELDS) s[f] += next[f] - (old?.[f] ?? 0);
    if (next.helper) s.helperOutput += next.output - (old?.output ?? 0);
    while (this.requests.size > MAX_REQUESTS) this.requests.delete(this.requests.keys().next().value);
    if (!next.helper) this.lastId = rec.id;
    if (!old && marker) {
      this.markers.push({ t, output: next.output, helper: next.helper, id: rec.id });
    } else if (old) {
      const m = this.markers.find(x => x.id === rec.id);
      if (m) m.output = next.output;
    }
    this.markers = this.markers.filter(m => t - m.t <= HISTORY_MS);
  }

  /** `fresh` is true when this message itself carried plan figures. */
  setLimits({ limits = null, context = null } = {}, t = null, { fresh = !!limits } = {}) {
    if (context !== this.context) this.contextAt = context && t !== null ? t : null;
    this.limits = limits; this.context = context;
    if (!fresh || t === null) return;
    this.limitsAt = t;
    if (limits?.fiveHour) this.pace.add(limits.fiveHour, t);
  }

  /** Adds the scope points that are due up to time `t` and returns just those. */
  advance(t) {
    if (this.nextPoint === null) this.nextPoint = t;
    if (t - this.nextPoint > HISTORY_MS) { this.nextPoint = t - HISTORY_MS + STEP_MS; this.points = []; }
    const added = [];
    while (this.nextPoint <= t) {
      const r = this.#read(this.nextPoint);
      const p = [this.nextPoint, r.rate, r.state];
      this.points.push(p); added.push(p);
      this.nextPoint += STEP_MS;
    }
    while (this.points.length && t - this.points[0][0] > HISTORY_MS) this.points.shift();
    return added;
  }

  history() { return this.points.slice(); }

  #session() { return this.totals ? { ...this.totals } : null; }

  /** Numbers and fixed words only. This is everything the stream view is ever sent. */
  snapshot(t) {
    const r = this.#read(t), ok = r.status === 'ok', l = this.lastId ? this.requests.get(this.lastId) : null;
    const seen = this.source && this.seenAt !== null;
    return {
      now: t,
      source: this.source,
      state: r.state,
      live: {
        status: r.status, reason: r.reason, rate: r.rate,
        peak: seen ? this.peak : null,
        avg: seen && this.activeMs >= PEAK_SPAN_MS ? Math.round((this.activeTokens / this.activeMs) * 1000) : null,
        turn: ok || r.status === 'lost' ? this.turn : null,
        turnCorrected: this.turnCorrected,
      },
      last: l ? { input: l.input, output: l.output, cacheRead: l.cacheRead, cacheWrite: l.cacheWrite } : null,
      session: this.#session(),
      limits: this.limits,
      limitsAt: this.limitsAt,
      model: this.model,
      pace: this.limits?.fiveHour ? this.pace.read(t) : null,
      context: this.context,
      contextAt: this.contextAt,
      lastRequestAt: this.lastRequestAt,
      memoryResetAt: this.memoryResetAt,
      turns: this.ledger.list(),
      markers: this.markers.filter(m => t - m.t <= HISTORY_MS).map(m => ({ t: m.t, output: m.output, helper: m.helper })),
    };
  }
}

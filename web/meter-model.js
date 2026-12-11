// Pure maths and wording for the token instrument. No DOM, so it runs in the page and in tests.
(function () {
  'use strict';
  const SCALE_MAX = 300;                       // tokens per second at the end of the dial; fixed, never auto-ranged
  const TICKS = [0, 10, 25, 50, 100, 150, 200, 300];
  const HOT_FROM = 200;
  const ATTACK_S = 0.14, RELEASE_S = 0.7;      // quick to rise, slow to fall
  // Degrees on a normal circle: 90 is straight up. PARK is the rest stop below zero, used when there is no signal.
  const ANGLE_PARK = 188, ANGLE_ZERO = 168, ANGLE_FULL = 12;

  const STATES = {
    generating: { label: 'GENERATING', color: '#ffd166' },
    'waiting-model': { label: 'WAITING FOR MODEL', color: '#b48cff' },
    tool: { label: 'WAITING ON TOOL', color: '#5aa9ff' },
    command: { label: 'RUNNING COMMAND', color: '#e8435c' },
    input: { label: 'WAITING FOR YOU', color: '#ff9f1c' },
    idle: { label: 'IDLE', color: '#8f8482' },
    unavailable: { label: 'NO TELEMETRY', color: '#6f6b6a' },
  };
  const stateInfo = s => STATES[s] || STATES.unavailable;

  /** 0..1 along the dial. A square root, so slow generation still visibly moves the needle. */
  const fraction = rate => (rate > 0 ? Math.sqrt(Math.min(rate, SCALE_MAX) / SCALE_MAX) : 0);
  /** Needle angle for a rate; null (no reading) parks it below zero, so it can never be mistaken for 0. */
  const angleFor = rate => (rate === null || rate === undefined ? ANGLE_PARK : ANGLE_ZERO - fraction(rate) * (ANGLE_ZERO - ANGLE_FULL));

  /** One step of the needle toward `target` (any unit) after `dt` seconds. Never overshoots. */
  function ease(pos, target, dt) {
    const tau = target > pos ? ATTACK_S : RELEASE_S;
    const next = pos + (target - pos) * (1 - Math.exp(-Math.max(0, dt) / tau));
    return Math.abs(next - target) < 0.0008 ? target : next;
  }

  /** Whole numbers with separators, shortened when long. A missing value is a dash, never 0. */
  function fmt(v) {
    if (v === null || v === undefined || !Number.isFinite(v)) return '—';
    const n = Math.round(v);
    if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e5) return Math.round(n / 1e3) + 'k';
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  /** An estimate is always marked as one. */
  const est = v => (v === null || v === undefined ? '—' : '≈' + fmt(v));

  /** The live counter is only shown to the nearest 100 once it passes 999. */
  const turnText = v => (v === null || v === undefined ? '—' : v >= 1000 ? '≈' + (v / 1000).toFixed(1) + 'k' : '≈' + v);

  function resetsIn(resetsAt, nowMs) {
    if (!resetsAt) return '';
    const mins = Math.round((resetsAt * 1000 - nowMs) / 60000);
    if (mins <= 0) return '';
    if (mins < 60) return `resets in ${mins}m`;
    if (mins < 48 * 60) return `resets in ${Math.floor(mins / 60)}h ${mins % 60}m`;
    return `resets in ${Math.round(mins / 1440)}d`;
  }

  /** Geiger clicks per second for a rate. Silent unless tokens are measurably arriving. */
  const clicksPerSecond = rate => (rate > 0 ? Math.min(30, 1 + rate / 8) : 0);

  /** How many Geiger pulses fall in the next `seconds`: a random (Poisson) count around the click rate. */
  function pulseCount(rate, seconds, random = Math.random) {
    const limit = Math.exp(-clicksPerSecond(rate) * seconds);
    let n = 0;
    for (let p = random(); p > limit; p *= random()) n++;
    return n;
  }

  /**
   * Adds new scope points, dropping old ones. Points already held are skipped (a page that has just joined gets
   * a few twice). A whole batch ending before what is held means the clock went back: a new timeline.
   */
  function mergePoints(points, added, now, keepMs = 60_000) {
    let list = points, fresh = added;
    if (added.length && list.length) {
      const held = list[list.length - 1][0];
      if (added[added.length - 1][0] < held) list = [];
      else fresh = added.filter(p => p[0] > held);
    }
    return list.concat(fresh).filter(p => now - p[0] <= keepMs);
  }

  globalThis.ClaudeGlassMeterModel = { SCALE_MAX, TICKS, HOT_FROM, ANGLE_PARK, ANGLE_ZERO, ANGLE_FULL, STATES, stateInfo, fraction, angleFor, ease, fmt, est, turnText, resetsIn, clicksPerSecond, pulseCount, mergePoints };
})();

// Reads Claude Code's own status line out of the terminal stream: the fun verb ("Pollinating..."), the seconds
// elapsed, and how many tokens have come back. Best effort. The format was captured from a real run
// ("2s · ↓ 25 tokens"); anything that does not match is ignored, and nothing here ever throws.
const CSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
const OSC = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
const PARTIAL_ESC = /\x1b(?:\[[0-9;?]*[ -/]*|\][^\x07\x1b]*)?$/; // an escape code cut off at the end of what we have so far
const STATS = /(?:(\d+)m\s*)?(\d+)s\s*·\s*(?:↓\s*([\d.,]+)\s*(k?)\s*tokens|esc to interrupt)/gi;
const VERB = /[✻✶✳✢✽*·]\s*([A-Z][a-z]+)(?:…|\.\.\.)/g;
const KEEP = 800;

const plain = s => s.replace(OSC, '').replace(CSI, '').replace(PARTIAL_ESC, '').replace(/\x1b/g, '').replace(/\r/g, '\n');

/**
 * @param {(stats:{verb:string,seconds:number|null,tokens:number|null,at:number,tokensChangedAt:number}) => void} onStats
 * @param {{now?:()=>number, minGapMs?:number}} [opts]
 */
export function createSpinnerParser(onStats, { now = Date.now, minGapMs = 250 } = {}) {
  let raw = '';   // raw text, so an escape code split across two chunks is stripped as a whole
  let cur = { verb: '', seconds: null, tokens: null, tokensChangedAt: 0, firstTokenAt: 0 };
  let last = null;
  let lastEmitAt = -Infinity;

  function push(chunk) {
    if (typeof chunk !== 'string' || !chunk) return;
    try {
      raw = (raw + chunk).slice(-KEEP * 2);
      const text = plain(raw).slice(-KEEP);
      const s = [...text.matchAll(STATS)].at(-1);
      const v = [...text.matchAll(VERB)].at(-1);
      if (!s && !v) return;
      const next = { ...cur };
      if (v) next.verb = v[1];
      if (v && s && v.index > s.index) {
        // A new spinner has started (a verb with no numbers yet): the old numbers belong to the previous turn.
        next.seconds = null; next.tokens = null; next.tokensChangedAt = 0; next.firstTokenAt = 0;
      } else if (s) {
        next.seconds = (s[1] ? Number(s[1]) * 60 : 0) + Number(s[2]);
        next.tokens = s[3] === undefined ? null : Math.round(parseFloat(s[3].replace(/,/g, '')) * (s[4] ? 1000 : 1));
      }
      if (next.tokens !== null && next.tokens !== cur.tokens) next.tokensChangedAt = now();
      // The first word of the reply: tokens appearing where there were none.
      if (next.tokens === null) next.firstTokenAt = 0; else if (cur.tokens === null) next.firstTokenAt = now();
      cur = next;
      const changed = !last || last.verb !== cur.verb || last.seconds !== cur.seconds || last.tokens !== cur.tokens;
      if (!changed || now() - lastEmitAt < minGapMs) return;
      lastEmitAt = now();
      last = { ...cur };
      onStats({ ...cur, at: lastEmitAt });
    } catch { /* never let an odd chunk reach the caller */ }
  }
  return { push };
}

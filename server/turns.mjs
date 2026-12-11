// Groups the measured token records by the user's request: from one prompt to the next. Pure: callers pass the times.
const KEEP = 30;
const FIELDS = ['input', 'output', 'cacheRead', 'cacheWrite', 'otherInput', 'otherOutput'];
const count = v => (Number.isFinite(v) && v > 0 ? v : 0);

export class TurnLedger {
  turns = []; // oldest first: {startedAt, records: Map(id -> record)}

  start(t) {
    this.turns.push({ startedAt: t, records: new Map() });
    while (this.turns.length > KEEP) this.turns.shift();
  }

  /** One finished model call. A repeat of an id keeps the largest values. `at` is when the call happened. */
  add(rec, at) {
    // A call already counted stays where it is; a new one goes to the request its time falls in.
    const turn = this.turns.find(x => x.records.has(rec.id)) || this.turns.findLast(x => x.startedAt <= at);
    if (!turn) return;
    const old = turn.records.get(rec.id);
    const next = { helper: !!rec.helper };
    for (const f of FIELDS) next[f] = Math.max(count(rec[f]), old?.[f] ?? 0);
    turn.records.set(rec.id, next);
  }

  /** Newest first. The four main figures leave helpers out; `helper` is everything the helpers used. */
  list(limit = 10) {
    return this.turns.slice(-limit).reverse().map(({ startedAt, records }) => {
      const sum = { startedAt, calls: records.size, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, helper: 0, other: 0 };
      for (const r of records.values()) {
        sum.other += r.otherInput + r.otherOutput;
        if (r.helper) sum.helper += r.input + r.output + r.cacheRead + r.cacheWrite;
        else for (const f of ['input', 'output', 'cacheRead', 'cacheWrite']) sum[f] += r[f];
      }
      return sum;
    });
  }
}

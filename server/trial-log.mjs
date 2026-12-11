// The local record of what the warnings would have done. It holds fixed words, a few numbers and a hashed session
// id: never a prompt, a command, a file name or error text.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const KINDS = ['would-warn', 'pace', 'unhelpful', 'missed', 'session'];
const RULES = ['memory', 'limit', 'repeat', 'loop', 'watch', 'urgent', 'startup', 'resume', 'clear', 'compact'];
const NUMBERS = ['pct', 'count', 'perHour', 'minutes'];

export function createTrialLog({ file, maxBytes = 262_144 }) {
  const lines = () => { try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean); } catch { return []; } };

  function add({ kind, rule, session, numbers } = {}) {
    if (!KINDS.includes(kind)) return;
    const entry = { t: Date.now(), kind, rule: RULES.includes(rule) ? rule : 'other', session: crypto.createHash('sha256').update(String(session ?? '')).digest('hex').slice(0, 12) };
    for (const key of NUMBERS) if (Number.isFinite(numbers?.[key])) entry[key] = Math.round(numbers[key]);
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.appendFileSync(file, JSON.stringify(entry) + '\n');
      if (fs.statSync(file).size <= maxBytes) return;
      // Over the limit: keep the newest half.
      const all = lines();
      let size = 0, from = all.length;
      while (from > 0 && size + all[from - 1].length + 1 <= maxBytes / 2) size += all[--from].length + 1;
      fs.writeFileSync(file, all.slice(from).join('\n') + '\n');
    } catch { /* the record is a help, never a reason to stop the dashboard */ }
  }

  const list = (limit = 200) => lines().slice(-limit).flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } });
  const clear = () => { try { fs.rmSync(file, { force: true }); } catch { /* already gone */ } };

  return { add, list, clear };
}

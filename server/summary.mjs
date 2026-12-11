// The plain-English summary card. Pulse asks Claude, in its own terminal only, to end each final reply with
// two headings; this reads them back from the reply. The words are Claude's. Nothing is filled in if they are missing.

import { PRODUCT_NAME } from './brand.mjs';
import { envVar } from './env.mjs';

// One line with no quotes or shell marks, so it is safe to pass on a Windows command line.
export const SUMMARY_PROMPT = [
  `The user watches this session in ${PRODUCT_NAME}, which shows them a summary card. They may read only that card.`,
  'When you finish your work and hand the turn back, end that final reply with a line that says WHAT I DID, then 1 to 4 short bullets starting with a hyphen,',
  'then a line that says WHAT YOU NEED TO DO, then 1 to 3 short bullets with the most important first, or one bullet that is only the word Nothing, with no other words.',
  'Write for someone who is not a programmer: everyday words, no jargon, each bullet under 20 words.',
  'Put in any decision or answer you need from them, anything that failed or was skipped, and anything not yet checked.',
  'Do not add these headings to messages sent between steps.',
].join(' ');

/** PULSE_NO_SUMMARY=1 turns it off. Your own --append-system-prompt is never replaced. */
export function summaryArgs(args, { isClaude, env = process.env, enabled = true }) {
  if (!enabled || !isClaude || envVar('NO_SUMMARY', env) || args.some(a => String(a).startsWith('--append-system-prompt'))) return args;
  return [...args, '--append-system-prompt', SUMMARY_PROMPT];
}

const MAX_ITEMS = 6, MAX_CHARS = 300;
const bare = line => line.replace(/\*\*|__|`/g, '').replace(/^\s*#+\s*/, '').trim();
const DID = /^what i did\s*:?$/i, TODO = /^what you need to do\s*:?$/i;
const BULLET = /^(?:[-*•▶]|\d+[.)])\s+/;

function bullets(lines) {
  const out = [];
  let open = false;
  for (const raw of lines) {
    const text = bare(raw);
    if (!text) { open = false; continue; }
    if (open && /^\s/.test(raw) && !BULLET.test(text)) out[out.length - 1] += ' ' + text;
    else out.push(text.replace(BULLET, ''));
    open = true;
  }
  return out.slice(0, MAX_ITEMS).map(t => (t.length > MAX_CHARS ? t.slice(0, MAX_CHARS - 1) + '…' : t));
}

/** A reply -> {did, todo, before}, or null unless it has both headings with something under them. */
export function parseSummary(reply) {
  if (typeof reply !== 'string') return null;
  const lines = reply.split(/\r?\n/);
  const did = lines.findLastIndex(l => DID.test(bare(l)));
  if (did < 0) return null;
  const todo = lines.findIndex((l, i) => i > did && TODO.test(bare(l)));
  if (todo < 0) return null;
  const done = bullets(lines.slice(did + 1, todo)), next = bullets(lines.slice(todo + 1));
  if (!done.length && !next.length) return null;
  // Only a bare "Nothing" means there is nothing to do. Anything longer is shown as written.
  const nothing = next.length === 1 && /^nothing( (right now|for now))?\.?$/i.test(next[0]);
  return { did: done, todo: nothing ? [] : next, before: lines.slice(0, did).join('\n').trim() };
}

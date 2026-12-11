// Reads the measured token usage Claude Code writes to its own transcript when each request finishes.
// A transcript holds the whole conversation. For usage this keeps numbers and a hashed id; the only text it passes on
// is what parseThoughtLine picks out for the dock's thinking panel.
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseThoughtLine } from './thoughts.mjs';

const CHUNK = 1024 * 1024;
const MAX_LINE = 16 * 1024 * 1024;
const n = v => (Number.isFinite(v) && v >= 0 ? v : 0);

export const projectsRoot = (env = process.env) => path.join(env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');

/** One transcript line -> {id, at, input, output, cacheRead, cacheWrite, otherInput, otherOutput, helper} or null. */
export function parseUsageLine(text, helper = false) {
  if (!text.includes('"usage"')) return null;
  let o; try { o = JSON.parse(text); } catch { return null; }
  const m = o?.message, u = m?.usage;
  if (o?.type !== 'assistant' || !u || typeof m.id !== 'string') return null;
  // A second model (the advisor, for one) is listed under iterations and is not part of the main totals.
  const other = (Array.isArray(u.iterations) ? u.iterations : []).filter(i => i && i.type !== 'message');
  const at = Date.parse(o.timestamp);
  return {
    id: crypto.createHash('sha256').update(m.id).digest('hex').slice(0, 16),
    at: Number.isFinite(at) ? at : null,
    input: n(u.input_tokens), output: n(u.output_tokens), cacheRead: n(u.cache_read_input_tokens), cacheWrite: n(u.cache_creation_input_tokens),
    otherInput: other.reduce((s, i) => s + n(i.input_tokens) + n(i.cache_read_input_tokens) + n(i.cache_creation_input_tokens), 0),
    otherOutput: other.reduce((s, i) => s + n(i.output_tokens), 0),
    helper: helper || o.isSidechain === true,
  };
}

/**
 * Follows the transcripts given to add() (and their helpers'), calling onRequest(record) for each request,
 * again only if its numbers grow. add() refuses anything outside Claude Code's projects folder.
 */
export function createTranscriptReader({ onRequest, onThought, onLine, root = projectsRoot() } = {}) {
  const base = path.resolve(root);
  const files = new Map(); // path -> {offset, rest: Buffer, helper, tag}
  const seen = new Map();  // id -> size of the largest record reported (the newest MAX_SEEN)
  const MAX_SEEN = 10_000;
  let running = Promise.resolve();

  const inside = p => { const r = path.relative(base, p); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };
  // `tag` says whose transcript it is (the dashboard's tab), so each session's numbers stay its own.
  const track = (p, helper, tag = 0) => { const st = files.get(p); if (!st) files.set(p, { offset: 0, rest: Buffer.alloc(0), helper, tag }); else if (tag && !st.tag) st.tag = tag; };

  function add(file, tag = 0) {
    if (typeof file !== 'string' || !file.endsWith('.jsonl')) return false;
    const full = path.resolve(file);
    if (!inside(full)) return false;
    track(full, false, tag);
    return true;
  }

  function report(rec, tag) {
    const size = rec.input + rec.output + rec.cacheRead + rec.cacheWrite + rec.otherInput + rec.otherOutput;
    if (seen.has(rec.id) && size <= seen.get(rec.id)) return;
    seen.delete(rec.id); seen.set(rec.id, size);
    if (seen.size > MAX_SEEN) seen.delete(seen.keys().next().value);
    onRequest?.(rec, tag);
  }

  async function read(file, st) {
    let handle;
    try {
      handle = await fs.open(file, 'r');
      const { size } = await handle.stat();
      if (size < st.offset) { st.offset = 0; st.rest = Buffer.alloc(0); }
      while (st.offset < size) {
        const buf = Buffer.alloc(Math.min(CHUNK, size - st.offset));
        const { bytesRead } = await handle.read(buf, 0, buf.length, st.offset);
        if (!bytesRead) break;
        st.offset += bytesRead;
        // Split on bytes, so a character cut between two reads is put back together before decoding.
        let data = Buffer.concat([st.rest, buf.subarray(0, bytesRead)]), nl;
        while ((nl = data.indexOf(10)) >= 0) {
          const rec = parseUsageLine(data.subarray(0, nl).toString('utf8'), st.helper);
          if (rec) report(rec, st.tag);
          if (onThought && !st.helper) for (const item of parseThoughtLine(data.subarray(0, nl).toString('utf8'))) onThought(item, st.tag);
          if (onLine && !st.helper) onLine(data.subarray(0, nl).toString('utf8'), st.tag); // e.g. the session's MCP reports
          data = data.subarray(nl + 1);
        }
        st.rest = data.length > MAX_LINE ? Buffer.alloc(0) : Buffer.from(data);
      }
    } catch { /* not there yet, or locked: try again next time */ }
    finally { await handle?.close().catch(() => {}); }
  }

  async function findHelpers() {
    for (const [file, st] of [...files]) {
      if (st.helper) continue;
      const dir = path.join(file.slice(0, -'.jsonl'.length), 'subagents');
      try { for (const name of await fs.readdir(dir)) if (name.endsWith('.jsonl')) track(path.join(dir, name), true, st.tag); } catch { /* no helpers */ }
    }
  }

  async function pass() {
    await findHelpers();
    for (const [file, st] of files) await read(file, st);
  }

  // One pass at a time, with at most one more waiting: a slow disk must not build up a queue.
  let queued = null;
  function poll() {
    queued ||= running = running.then(() => { queued = null; return pass(); }).catch(() => {});
    return queued;
  }

  /** Stops following a closed tab's transcripts. */
  function forget(tag) { if (tag) for (const [p, st] of files) if (st.tag === tag) files.delete(p); }
  const stats = () => ({ files: files.size, seen: seen.size });

  return { add, poll, forget, stats };
}

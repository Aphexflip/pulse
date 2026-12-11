// Detects what a project is made of from marker files. A bounded, read-only walk: depth 2, never enters
// node_modules or .git, stops after maxEntries, and never throws, even when the marker list is malformed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SKIP_DIRS = new Set(['node_modules', '.git']);
let lastGood = [];

/** Reads the marker list. A missing or broken file keeps the last good list, so a typo cannot crash Pulse. */
export function loadMarkers(file = path.join(here, 'stack-markers.json')) {
  try {
    const list = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (Array.isArray(list)) { lastGood = list; return list; }
  } catch { /* fall through to the last good list */ }
  return lastGood;
}

const fileMatches = (pattern, name) => (typeof pattern === 'string' && (pattern.startsWith('*.') ? name.endsWith(pattern.slice(1)) : name === pattern));
const names = v => (Array.isArray(v) ? v : []);

/**
 * @param {string} dir project folder
 * @param {Array<{id:string,label:string,files?:string[],dirs?:string[]}>} [markers]
 * @param {{maxEntries?:number}} [opts]
 * @returns {Array<{id:string,label:string,sub:string}>} in marker order; `sub` is the first matching path
 */
export function detectStack(dir, markers = loadMarkers(), { maxEntries = 2000 } = {}) {
  try {
    const list = Array.isArray(markers) ? markers.filter(m => m && typeof m === 'object' && typeof m.id === 'string') : [];
    const found = new Map();
    let seen = 0;
    const visit = (abs, rel, depth) => {
      let entries;
      try { entries = fs.readdirSync(abs, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1)); } catch { return; }
      const subdirs = [];
      for (const e of entries) {
        if (++seen > maxEntries) return;
        const relPath = rel ? `${rel}/${e.name}` : e.name;
        for (const m of list) {
          if (found.has(m.id)) continue;
          const hit = e.isDirectory() ? names(m.dirs).includes(e.name) : names(m.files).some(p => fileMatches(p, e.name));
          if (hit) found.set(m.id, { id: m.id, label: String(m.label ?? m.id), sub: relPath });
        }
        if (e.isDirectory() && depth < 2 && !SKIP_DIRS.has(e.name) && (!e.name.startsWith('.') || e.name === '.github')) subdirs.push([path.join(abs, e.name), relPath]);
      }
      for (const [a, r] of subdirs) { if (seen > maxEntries) return; visit(a, r, depth + 1); }
    };
    visit(dir, '', 0);
    return list.filter(m => found.has(m.id)).map(m => found.get(m.id));
  } catch { return []; }
}

// What `npm pack` would ship must run: every file a shipped module imports is shipped too.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).files;
const shipped = rel => files.some(f => (f.endsWith('/') ? rel.startsWith(f) : rel === f));

test('every relative import of a shipped module is itself shipped', () => {
  const seen = [];
  const walk = dir => { for (const n of fs.readdirSync(path.join(root, dir))) { const rel = path.posix.join(dir, n); if (fs.statSync(path.join(root, rel)).isDirectory()) walk(rel); else if (/\.m?js$/.test(n)) seen.push(rel); } };
  for (const f of files) if (f.endsWith('/')) walk(f.slice(0, -1)); else if (/\.m?js$/.test(f)) seen.push(f);
  assert.ok(seen.length > 20);
  for (const rel of seen) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    for (const [, spec] of src.matchAll(/(?:import\s[^'"]*from\s*|import\s*\(\s*|^import\s*)['"](\.{1,2}\/[^'"]+)['"]/gm)) {
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(rel), spec));
      assert.ok(shipped(target), `${rel} imports ${target}, which package.json "files" leaves out`);
    }
  }
});

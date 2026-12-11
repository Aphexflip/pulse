// Rebuilds the terminal's screen on the server so Claude Code's status line can be read as it looks.
// Claude Code 2.1.332 redraws only the characters that change, so the raw stream holds fragments
// ("34", "2s") that mean nothing without the screen they land on.
import { createRequire } from 'node:module';
import { createSpinnerParser } from './spinner.mjs';

const { Terminal } = createRequire(import.meta.url)('@xterm/headless');

// The spinner starts in the first column: a glyph, one word, an ellipsis, then maybe "( ... )".
const STATUS_LINE = /^[✻✶✳✢✽*·] \p{Lu}[\p{L}'-]*(?:…|\.\.\.)(?: \(.*)?$/u;

/** The bottom-most spinner line among the screen's rows, or ''. */
export function findStatusLine(rows) {
  for (let i = rows.length - 1; i >= 0; i--) {
    const line = String(rows[i]).trimEnd();
    if (STATUS_LINE.test(line)) return line;
  }
  return '';
}

/**
 * Feed it the terminal's output; it calls onStats with the spinner's verb, seconds and tokens.
 * The screen is looked at no more often than `everyMs`. Best effort: nothing here ever throws.
 */
export function createScreenReader(onStats, { cols = 100, rows = 30, everyMs = 100 } = {}) {
  let screen = new Terminal({ cols, rows, scrollback: 0, allowProposedApi: true });
  let timer = null, last = '';
  const parser = createSpinnerParser(onStats, { minGapMs: 0 });

  function look() {
    timer = null;
    if (!screen) return;
    try {
      const buf = screen.buffer.active, lines = [];
      for (let i = 0; i < screen.rows; i++) lines.push(buf.getLine(buf.baseY + i)?.translateToString(true) || '');
      const line = findStatusLine(lines);
      if (line && line !== last) { last = line; parser.push(line + '\n'); }
    } catch { /* an odd screen must never hurt the terminal */ }
  }

  return {
    write(data) {
      try { screen?.write(data, () => { if (screen) timer ||= setTimeout(look, everyMs); }); } catch { /* ignore */ }
    },
    resize(c, r) { try { screen?.resize(c, r); } catch { /* ignore */ } },
    dispose() { clearTimeout(timer); try { screen?.dispose(); } catch { /* ignore */ } screen = null; },
  };
}

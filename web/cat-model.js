// The rules for the small hunting cat beside the timer. No DOM here, so the rules can be tested.
// Honest by design: prey appear only for real steps, and an idle cat never looks like Claude is working.
(function () {
  'use strict';
  const THEMES = {
    mice: { prey: '🐭', trouble: '🐀', name: 'mice' },
    fish: { prey: '🐟', trouble: '🦈', name: 'fish' },
    butterflies: { prey: '🦋', trouble: '🐝', name: 'butterflies' },
    birds: { prey: '🐦', trouble: '🦅', name: 'birds' },
    yarn: { prey: '🧶', trouble: '🪢', name: 'yarn' },
  };
  const THEME_KEYS = Object.keys(THEMES);
  const NAP_AFTER_MS = 2 * 60_000; // the cat naps only after you have been away this long, and never while Claude works
  const IDLE_ACTS = ['groom', 'stretch', 'tail', 'yarn', 'look'];
  const IDLE_WORDS = { groom: 'washing up', stretch: 'stretching', tail: 'chasing its tail', yarn: 'playing with yarn', look: 'looking around' };

  /** A hash of a string picks a theme, so a session keeps one theme and a new session usually gets another. */
  const themeFor = seed => THEMES[THEME_KEYS[Math.abs([...String(seed)].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) | 0, 7)) % THEME_KEYS.length]];

  /** What one narrated event means for the cat: { busy, prey, trouble, freeze, cheer } (all optional). */
  function react(ev, busy) {
    if (!ev) return { busy };
    if (ev.kind === 'prompt') return { busy: true };
    if (ev.kind === 'done') return { busy: false, cheer: true };
    if (ev.kind === 'notify') return { busy, freeze: true };
    if (ev.failed && ev.phase === 'end') return { busy, trouble: true };
    if (ev.phase === 'start' && ev.kind !== 'session') return { busy: true, prey: true };
    return { busy };
  }

  /** The cat may nap only when Claude is idle and you have been away a while. */
  const shouldNap = (busy, awayMs) => !busy && awayMs >= NAP_AFTER_MS;

  /** An idle activity different from the last one, chosen by a number from 0 to 1. */
  function nextIdle(last, roll) {
    const options = IDLE_ACTS.filter(a => a !== last);
    return options[Math.min(options.length - 1, Math.floor(roll * options.length))];
  }

  globalThis.ClaudeGlassCat = { THEMES, THEME_KEYS, NAP_AFTER_MS, IDLE_ACTS, IDLE_WORDS, themeFor, react, shouldNap, nextIdle };
})();

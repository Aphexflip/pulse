// The one-time "Enjoying Pulse?" card. Rules only, so they can be tested without a page.
// It counts finished replies from this window's own Claude, live only (never a replay or a reconnect's backlog),
// and asks once, ever: after the third. Nothing is offered in return for a star.
(function () {
  'use strict';
  const AFTER = 3, KEY = 'pulse.star', URL = 'https://github.com/Aphexflip/pulse';
  const counts = (ev, opts = {}) => !!ev && ev.kind === 'done' && !!ev.dock && !opts.replay;
  const shouldShow = ({ finished, stored, recorded }) => !recorded && stored !== 'asked' && finished >= AFTER;
  globalThis.PulseStar = { AFTER, KEY, URL, counts, shouldShow };
})();

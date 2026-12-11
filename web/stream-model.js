// What the stream view does when its connection closes. Pure, so it is tested without a browser.
(function () {
  'use strict';
  /** A refused key (4401) is not "the dashboard stopped": retrying would reload the page forever. */
  function onClose(code) {
    if (code === 4401) return { retry: false, message: 'This stream address has no valid key. Copy the full Stream view address (it ends in #k=…) from the dashboard or its console window.' };
    return { retry: true, message: 'The dashboard is not running. Reconnecting…' };
  }
  globalThis.StreamModel = { onClose };
})();

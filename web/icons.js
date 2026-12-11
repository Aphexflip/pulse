// One set of line icons, drawn on a 24x24 grid, so every icon matches. Fixed shapes only: no outside files.
(function () {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const PATHS = {
    you: 'M12 4a4 4 0 1 0 0 8a4 4 0 1 0 0-8M4 21c0-4 3.6-6 8-6s8 2 8 6',
    claude: 'M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6L5.6 18.4',
    files: 'M6 3h8l5 5v13H6zM14 3v5h5M9 13h7M9 17h7',
    term: 'M3 5h18v14H3zM7 9l3 3-3 3M13 15h4',
    web: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
    helper: 'M9 5a3 3 0 1 0 0 6a3 3 0 1 0 0-6M3 20c0-3.5 2.7-5 6-5s6 1.5 6 5M16 6a3 3 0 0 1 0 5.5M18 15.5c2 .8 3 2.3 3 4.5',
    cloud: 'M7 19a4.5 4.5 0 0 1-.5-9A6 6 0 0 1 18 9.5a4.8 4.8 0 0 1-.5 9.5z',
    search: 'M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13M15.5 15.5L21 21',
    edit: 'M4 20l1-5L16 4l4 4L9 19zM14 6l4 4',
    tool: 'M14.5 5.5a4.5 4.5 0 0 0-5 6L3 18l3 3 6.5-6.5a4.5 4.5 0 0 0 6-5L15 13l-4-4z',
    waiting: 'M12 3l10 18H2zM12 10v5M12 18v.2',
    done: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M7.5 12.5l3 3 6-6.5',
    idle: 'M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z',
    database: 'M4 6c0-4 16-4 16 0s-16 4-16 0v12c0 4 16 4 16 0V6M4 12c0 4 16 4 16 0',
    box: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9',
    bell: 'M6 17V11a6 6 0 0 1 12 0v6l2 1H4zM10 21h4',
    plug: 'M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4',
  };
  // A phase borrows the icon of the thing it works on.
  const ALIAS = { thinking: 'claude', reading: 'files', searching: 'search', editing: 'edit', running: 'term' };
  const name = key => (PATHS[key] ? key : ALIAS[key] || 'box');

  function icon(key, attrs = {}) {
    const svg = document.createElementNS(NS, 'svg');
    for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', class: 'icn', 'aria-hidden': 'true', ...attrs })) svg.setAttribute(k, v);
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', PATHS[name(key)]);
    svg.append(path);
    return svg;
  }

  globalThis.ClaudeGlassIcons = { icon, name };
})();

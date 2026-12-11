// The MCP servers window, without the page: words, lights, icons, filtering. Loaded by the page and by node tests.
(function () {
  'use strict';

  // status -> [light, short text, what it means]. Every state has its own words, so colour is never the only signal.
  const STATUS = {
    connected: ['green', 'Connected', 'This session reported the server connected.'],
    connecting: ['amber', 'Connecting', 'This session is still connecting to it.'],
    auth: ['amber', 'Sign-in needed', 'The server needs you to sign in. Use /mcp in the terminal; nothing signs in by itself.'],
    failed: ['red', 'Failed', 'This session could not connect to it.'],
    disconnected: ['red', 'Disconnected', 'It was connected in this session and has since dropped.'],
    configured: ['gray', 'Configured', 'Listed in a config file, but this session has not reported it. Not proof of a connection.'],
    disabled: ['gray', 'Disabled', 'Turned off or not approved for this folder.'],
    unknown: ['gray', 'Unknown', 'Seen, but nothing says whether it is connected.'],
    stale: ['gray', 'Stale', 'The last report is old: the session ended or it came from an earlier run.'],
  };
  const PROBLEM = new Set(['failed', 'disconnected', 'auth', 'connecting']);
  const QUIET = new Set(['configured', 'disabled', 'unknown', 'stale']);

  const status = s => STATUS[s] || STATUS.unknown;

  // Plain monogram badges drawn here, not company logos: a short mark and a colour per provider.
  const PROVIDERS = [
    [/github/i, 'GH', '#8b949e'], [/gitlab/i, 'GL', '#fc6d26'], [/notion/i, 'N', '#d6d6d6'], [/figma/i, 'Fi', '#a259ff'],
    [/slack/i, 'Sl', '#e01e5a'], [/linear/i, 'Li', '#5e6ad2'], [/atlassian|jira|confluence/i, 'At', '#2684ff'],
    [/gmail/i, 'Gm', '#ea4335'], [/calendar/i, 'Ca', '#4285f4'], [/drive/i, 'Dr', '#34a853'], [/sheets/i, 'Sh', '#0f9d58'],
    [/slides/i, 'Sd', '#f4b400'], [/google docs|\bdocs\b/i, 'Do', '#4285f4'], [/microsoft|outlook|365|sharepoint/i, 'Ms', '#00a4ef'],
    [/dropbox/i, 'Db', '#0061ff'], [/stripe/i, 'St', '#635bff'], [/paypal/i, 'PP', '#009cde'], [/canva/i, 'Cv', '#00c4cc'],
    [/cloudflare/i, 'CF', '#f38020'], [/datadog/i, 'DD', '#9b59d0'], [/pagerduty/i, 'PD', '#06ac38'], [/intercom/i, 'IC', '#1f8ded'],
    [/monday/i, 'Mo', '#ff3d57'], [/clickup/i, 'CU', '#7b68ee'], [/amplitude/i, 'Am', '#1e61f0'], [/ahrefs/i, 'Ah', '#ff8800'],
    [/sentry/i, 'Se', '#a78bfa'], [/postgres|mysql|sqlite|database|\bdb\b/i, 'DB', '#5aa9ff'], [/playwright|puppeteer|browser|chrome/i, 'Br', '#2ead33'],
    [/file ?system|files/i, 'FS', '#d9a93a'], [/docker/i, 'Dk', '#2496ed'], [/aws|amazon/i, 'AW', '#ff9900'],
    [/claude|anthropic|artifacts/i, 'Cl', '#d97757'], [/taskmaster|task/i, 'Tk', '#b48cff'],
  ];
  /** The badge for a server: {mark, color} for a known provider, or null for the generic plug icon. */
  function provider(name) {
    const bare = String(name || '').replace(/^claude\.ai /, '').replace(/^plugin:[^:]+:/, '');
    for (const [re, mark, color] of PROVIDERS) if (re.test(bare)) return { mark, color };
    return null;
  }

  const SCOPE = { user: 'your account', local: 'this folder (private)', project: 'this project (.mcp.json)', plugin: 'plugin', 'claude.ai': 'claude.ai connector' };
  const scopeText = s => SCOPE[s] || null;

  function ago(t, now = Date.now()) {
    if (!Number.isFinite(t)) return null;
    const s = Math.max(0, Math.round((now - t) / 1000));
    if (s < 5) return 'just now';
    if (s < 60) return `${s} s ago`;
    if (s < 3600) return `${Math.round(s / 60)} min ago`;
    if (s < 86400) return `${Math.round(s / 3600)} h ago`;
    return `${Math.round(s / 86400)} d ago`;
  }

  /** The detail line under a server's name: where it is configured, how it connects, tools, when last reported. */
  function details(r, now = Date.now()) {
    const bits = [];
    const sc = scopeText(r.scope); if (sc) bits.push(sc);
    if (r.transport) bits.push(r.transport);
    if (r.tools) bits.push(`${r.tools} tool${r.tools === 1 ? '' : 's'}`);
    if (r.source === 'config') bits.push('not reported by this session');
    else if (r.source === 'probe') bits.push('seen only by the separate check');
    else if (r.verifiedAt) bits.push(`reported ${ago(r.verifiedAt, now)}`);
    if (r.status === 'stale' && r.was) bits.push(`last said: ${status(r.was)[1].toLowerCase()}`);
    return bits.join(' · ');
  }

  /** The probe's line, always labelled as a separate check so it is never read as this session's state. */
  function probeLine(r, now = Date.now()) {
    if (!r.probe) return null;
    const when = ago(r.probe.at, now);
    return `Separate check${when ? ' ' + when : ''}: ${status(r.probe.status)[1]}${r.probe.error ? ' (' + r.probe.error + ')' : ''}. Not this session.`;
  }

  function errorLine(r) {
    if (r.status !== 'failed' && !(r.status === 'stale' && r.was === 'failed')) return null;
    const bits = [r.errorCode ? `code ${r.errorCode}` : null, r.error, r.willRetry ? `retries ${r.willRetry.replace(/_/g, ' ')}` : null].filter(Boolean);
    return bits.length ? bits.join(' · ') : null;
  }

  const FILTERS = { all: () => true, ok: r => r.status === 'connected', problem: r => PROBLEM.has(r.status), quiet: r => QUIET.has(r.status) };
  function filter(rows, { query = '', which = 'all' } = {}) {
    const q = String(query).trim().toLowerCase();
    const f = FILTERS[which] || FILTERS.all;
    return (rows || []).filter(r => f(r) && (!q || r.name.toLowerCase().includes(q) || (scopeText(r.scope) || '').toLowerCase().includes(q) || status(r.status)[1].toLowerCase().includes(q)));
  }

  /** Header count: "3/5". Only servers this session reported connected count as connected. */
  function count(view) { return view ? `${view.connected}/${view.total}` : '0/0'; }
  /** The header button's light: red if anything failed or dropped, amber if waiting, green if all fine, gray if none. */
  function overall(view) {
    const rows = view?.servers || [];
    if (rows.some(r => r.status === 'failed' || r.status === 'disconnected')) return 'red';
    if (rows.some(r => r.status === 'auth' || r.status === 'connecting')) return 'amber';
    if (rows.some(r => r.status === 'connected')) return 'green';
    return 'gray';
  }

  const PROBE_PROBLEM = { 'missing-cli': 'Claude Code was not found on this PC, so the check could not run.', timeout: 'The check took longer than a minute and was stopped.', unreadable: 'The check ran, but its answer could not be read.', failed: 'The check could not run.' };
  const probeProblem = p => (p && p.problem ? PROBE_PROBLEM[p.problem] || PROBE_PROBLEM.failed : null);

  /** What the window says when the session has nothing to show. */
  function emptyText(view) {
    if (!view) return 'No session yet. Servers appear once Claude Code starts in a tab.';
    if (view.endedAt) return 'This session has ended. Nothing is connected through it now.';
    if (!view.reportedAt) return 'This session has not reported its MCP servers yet. They usually appear after the first prompt.';
    return 'This session reports no MCP servers.';
  }

  globalThis.McpModel = { STATUS, status, provider, scopeText, ago, details, probeLine, errorLine, filter, count, overall, probeProblem, emptyText };
})();

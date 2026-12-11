// Writes demo/sample-session.jsonl: a hand-written (NOT recorded) session in the same shape `pulse --record` saves.
// Run: node demo/make-sample.mjs
import fs from 'node:fs';

const cwd = '/demo/shop';
const base = (promptId) => ({ session_id: 'demo1234abcd', cwd, prompt_id: promptId });
const lines = [];
let t = 0;
const at = (gapMs, body) => { t += gapMs; lines.push({ ts: t, body }); };
let n = 0;
const tool = () => `toolu_demo${++n}`;

at(0, { hook_event_name: 'SessionStart', ...base('p1') });
at(800, { hook_event_name: 'UserPromptSubmit', prompt: 'add a login page', ...base('p1') });
for (const f of ['src/app.js', 'src/routes.js', 'wrangler.jsonc']) {
  const id = tool();
  at(1500, { hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: `${cwd}/${f}` }, tool_use_id: id, ...base('p1') });
  at(600, { hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: `${cwd}/${f}` }, tool_use_id: id, tool_response: {}, duration_ms: 12, ...base('p1') });
}
{
  const id = tool();
  at(2500, { hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: `${cwd}/src/login.js`, old_string: 'export default null', new_string: 'export default function Login() {\n  return renderForm()\n}' }, tool_use_id: id, ...base('p1') });
  at(500, { hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: `${cwd}/src/login.js` }, tool_use_id: id, tool_response: {}, ...base('p1') });
}
for (let i = 0; i < 3; i++) {
  const id = tool();
  at(1800, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'npm test' }, tool_use_id: id, ...base('p1') });
  at(1200, { hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'npm test' }, tool_use_id: id, error: 'Exit code 1', is_interrupt: false, ...base('p1') });
}
at(6000, { hook_event_name: 'UserPromptSubmit', prompt: 'run just the login test and show me the exact error', ...base('p2') });
{
  const id = tool();
  at(1500, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'node --test test/login.test.js' }, tool_use_id: id, ...base('p2') });
  at(1200, { hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'node --test test/login.test.js' }, tool_use_id: id, error: 'Exit code 1', ...base('p2') });
}
{
  const id = tool();
  at(2000, { hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: `${cwd}/src/login.js`, old_string: 'renderForm()', new_string: 'renderForm({ csrf: true })' }, tool_use_id: id, ...base('p2') });
  at(500, { hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: `${cwd}/src/login.js` }, tool_use_id: id, tool_response: {}, ...base('p2') });
}
{
  const id = tool();
  at(1500, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'npm test' }, tool_use_id: id, ...base('p2') });
  at(1500, { hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_input: { command: 'npm test' }, tool_use_id: id, tool_response: { stdout: 'ok' }, ...base('p2') });
}
at(1200, { hook_event_name: 'Stop', ...base('p2') });

fs.writeFileSync(new URL('./sample-session.jsonl', import.meta.url), lines.map(l => JSON.stringify(l)).join('\n') + '\n');
console.log(`wrote ${lines.length} events, ${(t / 1000).toFixed(0)}s of session time`);

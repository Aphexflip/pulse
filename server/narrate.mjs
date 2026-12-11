// Turns a raw Claude Code hook payload into a small, plain-English event the page can draw.
import path from 'node:path';
import { errorSignature } from './warn-rules.mjs';

const MAX_TEXT = 240;
const MAX_DIFF_LINES = 40;

export function clip(value, n = MAX_TEXT) {
  const s = String(value ?? '');
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

export function relPath(p, cwd) {
  if (!p) return '';
  const s = String(p);
  if (cwd) {
    const r = path.relative(cwd, s);
    if (r && !r.startsWith('..') && !path.isAbsolute(r)) return r.replaceAll('\\', '/');
  }
  return s.replaceAll('\\', '/');
}

const COMMAND_HINTS = [
  [/^\s*git\s+status\b/, 'checking what has changed'],
  [/^\s*git\s+diff\b/, 'looking at exactly what changed'],
  [/^\s*git\s+log\b/, 'reading the history of changes'],
  [/^\s*git\s+(add|stage)\b/, 'getting changes ready to save'],
  [/^\s*git\s+commit\b/, 'saving a snapshot of the work (a commit)'],
  [/^\s*git\s+push\b/, 'sending the work to GitHub'],
  [/^\s*git\s+pull\b/, 'getting the latest work from GitHub'],
  [/^\s*git\s+(checkout|switch)\b/, 'switching to a different branch'],
  [/\b(npm|pnpm|yarn|bun)\s+(run\s+)?test\b|\bnode\s+--test\b|\bpytest\b|\bvitest\b|\bjest\b|\bcargo\s+test\b|\bgo\s+test\b/, 'running the tests to check the work'],
  [/\b(npm|pnpm|yarn|bun)\s+(i|install|add)\b|\bpip\s+install\b/, 'installing the packages the project needs'],
  [/\b(npm|pnpm|yarn|bun)\s+run\s+build\b|\bnpm\s+run\s+build\b|\bcargo\s+build\b/, 'building the project'],
  [/^\s*(ls|dir|tree)\b/, 'looking at what files are here'],
  [/^\s*(cat|type|head|tail)\b/, 'reading a file from the terminal'],
  [/^\s*(rm|del|rmdir)\b/, 'deleting something'],
  [/^\s*(mkdir|md)\b/, 'making a new folder'],
];

export function explainCommand(cmd) {
  const c = String(cmd ?? '');
  for (const [re, text] of COMMAND_HINTS) if (re.test(c)) return text;
  return 'running a command';
}

function diffLines(oldText, newText) {
  const out = [];
  const add = (sign, text) => {
    for (const line of String(text ?? '').split(/\r?\n/)) {
      if (out.length >= MAX_DIFF_LINES) return;
      out.push({ sign, text: clip(line, 160) });
    }
  };
  if (oldText) add('-', oldText);
  if (newText) add('+', newText);
  return out;
}

/**
 * @param {object} hook Raw JSON Claude Code sends to a hook on stdin.
 * @returns {object|null} A drawable event, or null when there is nothing to show.
 */
export function narrate(hook) {
  if (!hook || typeof hook !== 'object') return null;
  const name = hook.hook_event_name;
  const cwd = hook.cwd || '';
  const base = { session: hook.session_id ? String(hook.session_id).slice(0, 8) : '', cwd: String(cwd), promptId: hook.prompt_id ? String(hook.prompt_id) : '' };

  switch (name) {
    case 'UserPromptSubmit':
      return { ...base, kind: 'prompt', phase: 'start', text: `You asked: “${clip(hook.prompt, 140)}”` };
    case 'Stop':
      return { ...base, kind: 'done', phase: 'end', text: 'Finished. Your turn.' };
    case 'SubagentStop':
      return { ...base, kind: 'agent', phase: 'end', text: 'A helper finished its job.' };
    case 'Notification':
      return { ...base, kind: 'notify', phase: 'start', text: clip(hook.message || 'Claude needs your attention.') };
    case 'SessionStart':
      return { ...base, kind: 'session', phase: 'start', cleared: hook.source === 'clear', memoryReset: hook.source === 'clear' || hook.source === 'compact', text: 'A new Claude Code session started.' };
    case 'PreToolUse':
    case 'PostToolUse':
      return narrateTool(hook, name === 'PreToolUse' ? 'start' : 'end', base);
    case 'PostToolUseFailure':
      return narrateTool(hook, 'end', base, true);
    default:
      return null;
  }
}

// Claude Code reports a failed tool call as its own event (PostToolUseFailure) with an `error` string.
function narrateTool(hook, phase, base, failure = false) {
  const ev = narrateToolInner(hook, phase, base);
  if (!failure) return ev;
  // is_interrupt means the user stopped it (pressed Esc). That is not Claude failing.
  const interrupted = hook.is_interrupt === true;
  // The signature is taken from the whole error: the part shown on screen is cut short.
  return { ...ev, failed: !interrupted, interrupted, error: clip(hook.error, 200), errorSig: errorSignature(hook.error), text: `${interrupted ? 'Stopped' : 'Failed'}: ${ev.target || ev.tool || 'a tool'}` };
}

function narrateToolInner(hook, phase, base) {
  const tool = String(hook.tool_name || '');
  const input = hook.tool_input && typeof hook.tool_input === 'object' ? hook.tool_input : {};
  const cwd = base.cwd;
  const done = phase === 'end';
  const id = hook.tool_use_id ? String(hook.tool_use_id) : '';
  const failed = done && hook.tool_response && typeof hook.tool_response === 'object' && hook.tool_response.is_error === true;
  const ev = { ...base, phase, tool, toolUseId: id, failed, interrupted: false, error: '', durationMs: Number.isFinite(hook.duration_ms) ? hook.duration_ms : null };

  switch (tool) {
    case 'Read': {
      const file = relPath(input.file_path, cwd);
      return { ...ev, kind: 'read', target: file, text: done ? `Read ${file}` : `Reading ${file} to understand it` };
    }
    case 'Edit':
    case 'MultiEdit': {
      const file = relPath(input.file_path, cwd);
      const edits = tool === 'MultiEdit' && Array.isArray(input.edits) ? input.edits : [input];
      const diff = edits.flatMap(e => diffLines(e.old_string, e.new_string)).slice(0, MAX_DIFF_LINES);
      return { ...ev, kind: 'edit', target: file, diff, text: done ? `Changed ${file}` : `Changing ${file}` };
    }
    case 'Write': {
      const file = relPath(input.file_path, cwd);
      return { ...ev, kind: 'write', target: file, diff: diffLines('', input.content), text: done ? `Wrote ${file}` : `Writing a new file: ${file}` };
    }
    case 'NotebookEdit': {
      const file = relPath(input.notebook_path, cwd);
      return { ...ev, kind: 'edit', target: file, diff: diffLines('', input.new_source), text: done ? `Changed ${file}` : `Changing ${file}` };
    }
    case 'Bash': {
      const cmd = clip(input.command, 200);
      const why = explainCommand(input.command);
      return { ...ev, kind: 'shell', target: cmd, why: done ? '' : clip(input.description, 200), text: done ? `Finished ${why}` : `Now ${why}` };
    }
    case 'Grep': {
      const pat = clip(input.pattern, 80);
      return { ...ev, kind: 'search', target: pat, text: done ? `Searched for “${pat}”` : `Searching the project for “${pat}”` };
    }
    case 'Glob': {
      const pat = clip(input.pattern, 80);
      return { ...ev, kind: 'search', target: pat, text: done ? `Looked for files like ${pat}` : `Looking for files like ${pat}` };
    }
    case 'WebFetch':
      return { ...ev, kind: 'web', target: clip(input.url, 120), text: done ? 'Read a web page' : `Reading a web page: ${clip(input.url, 100)}` };
    case 'WebSearch':
      return { ...ev, kind: 'web', target: clip(input.query, 100), text: done ? 'Searched the web' : `Searching the web for “${clip(input.query, 80)}”` };
    case 'Task':
    case 'Agent':
      return { ...ev, kind: 'agent', target: clip(input.description || input.subagent_type, 100), text: done ? 'A helper finished its job' : `Handing a job to a helper: ${clip(input.description || 'a subtask', 100)}` };
    case 'TodoWrite':
      return { ...ev, kind: 'plan', target: '', text: done ? 'Updated its to-do list' : 'Planning the steps' };
    default:
      return { ...ev, kind: 'tool', target: tool, text: done ? `Finished using ${tool}` : `Using ${tool || 'a tool'}` };
  }
}

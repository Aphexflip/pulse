# Security

Pulse gives a local web page control of a terminal, so security reports are taken seriously. The design is described in the README's [safety model](README.md#safety-model).

## Reporting a problem

Please report it privately: on the repository's **Security** tab, choose **Report a vulnerability**. Do not open a public issue for a security problem.

Say what you did, what happened and which version you used. Leave out real keys, tokens and private project details.

Only the latest version is supported.

## Threat model (local dashboard)

What it protects: the terminal (typing into Claude Code), the hook and page secrets, and what your sessions show (prompts, commands, file names, thinking summaries).

| Who | Can they… | Stopped by |
|---|---|---|
| A web site you visit | Reach the server through your browser, or rebind a DNS name to 127.0.0.1 | Listening on 127.0.0.1 only; `Host` and `Origin` checks; the page key travels in the address after `#`, which browsers never send to a server |
| A web site you visit | Post fake hook events | The hook secret, and refusal of any request with an `Origin` header |
| A web site you visit | Frame the page and trick clicks | `X-Frame-Options: DENY` and `frame-ancestors 'none'` |
| Text inside a session (a file, a command's output) | Run script in the page | Every piece of session text is drawn with `textContent`, under a strict Content-Security-Policy |
| Another Claude Code window on the same PC | Have its prompts and commands shown on this dashboard | The server sends other windows' events only to a page that asked for **All sessions** |
| Someone with the stream view address | Read prompts or type | That key receives meter readings only; it cannot see events or reach the terminal |
| Another program running as you | Read `~/.pulse/runtime.json` and post events, or open the page | Not stopped. Anything running as your Windows user can already read your files and your Claude Code settings |

Limits on what it accepts: a hook body over 256 KB is refused and noted in `stop-reasons.log`; the hook itself drops tool results and clips long text, so an ordinary event is never that big. Everything kept in memory has a ceiling (event list, terminal output per tab, request ids, sessions), so a long session cannot grow it without limit.

The MCP servers window reads only server names and states from each tab's own transcript, plus names, scope and transport from the MCP config files (`~/.claude.json`, `.mcp.json`, the settings files). It never keeps or shows addresses, headers, environment values, commands, arguments or tool inputs, and errors are cleaned of addresses, paths, request ids and key-like text. Its `claude mcp list` check runs only after two clicks on the page, never by itself, and sends no prompt.

What leaves the PC: nothing, apart from Claude Code's own traffic. The dashboard makes no AI calls of its own. The startup check for the thinking option runs `claude` with an unknown option and `--version` only, so it can never send a prompt.


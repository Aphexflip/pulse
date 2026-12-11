# Pulse

A dashboard for [Claude Code](https://claude.com/claude-code) that shows you, **in plain English**, what Claude is doing and what it needs from you. The real terminal sits in the middle. Around it, small windows show which files Claude is reading, what it's changing, which commands it runs, and a short summary when it finishes.

If you've ever watched an AI coding tool scroll by and thought "what is it actually doing?", this is for you.

**[See it in action at rsymo.com/pulse](https://rsymo.com/pulse/)** · If Pulse helps you, a ⭐ helps other people find it.

![Pulse during a request: Claude's steps on the left, the cat in the timer box, the flow map with its pop-up bubble below the terminal, and files, changes and usage on the right](docs/screenshots/pulse.png)

*The bundled sample session replayed, with no real terminal session. A replay has no live readings, so the token gauge shows no signal.*

> Status: early (v0.3). Windows is what's tested.

**Contents:** [Install](#install) · [Summary card](#the-summary-card) · [Left column](#claudes-thinking-and-the-live-log) · [Usage, coach and alerts](#usage-coach-last-turn-and-alerts) · [Flow map](#the-flow-map) · [Token instrument](#the-token-activity-instrument) · [Safety](#safety-model) · [Troubleshooting](#troubleshooting) · [Changelog](CHANGELOG.md) · [User guide and FAQ](docs/guide.md)

## Install

You need **Node 22 or newer** and **Claude Code**.

```
git clone https://github.com/Aphexflip/pulse.git
cd pulse
npm install
npm link                  # gives you the `pulse` command
npm run setup             # preview the hook change (changes nothing)
npm run setup -- --write  # apply it (saves a backup first)
```

Then, from any project folder:

```
pulse              # starts Claude here and opens the dashboard
```

Claude starts in the folder you ran `pulse` from. On Windows you can also double-click `bin\start-pulse.cmd`, or drag a project folder onto it.

Press **F9** (or the button) for Focus mode, which fades the side windows while you work. Esc is left alone because Claude Code uses it to interrupt.

The hook runs for every Claude Code session on your computer. By default the page shows only the terminal in this window; **All sessions** shows the rest.

**Upgrading from Claude Glass (or the older names cockpit and codedock):** run `npm link` and `npm run setup -- --write` again. Setup replaces the old hooks with the new ones. The `claude-glass` command, `bin\start-claude-glass.cmd`, `CLAUDE_GLASS_*` environment variables and the `~/.claude-glass` settings folder all keep working. New installs use `PULSE_*` and `~/.pulse`.

**To uninstall:** `npm run setup -- --remove --write`, then `npm unlink -g pulse`.

## The summary card

When Claude finishes, a **Summary** card appears at the top of the left column:

- **What you need to do**, highlighted. Decisions Claude is waiting on, things to check, anything skipped.
- **What Claude did**, in a few short bullets.
- How long it took, files changed and commands run, plus a **red warning if any step failed**.

**Who writes it:** Claude does. Pulse adds one instruction to the terminal it starts (`claude --append-system-prompt`) asking each final reply to end with those two headings, in everyday words. That means:

- It also appears at the end of replies in the terminal, and uses a little more of your plan each time.
- It is Claude's own account, so it can be incomplete or wrong. The failed-step warning and the counts come from Claude Code's events, not from Claude's words.
- If a reply has no summary, the card says so and shows the end of the reply. Pulse never writes one itself.

Set `PULSE_NO_SUMMARY=1` to turn it off. The next request clears the card.

## Claude, step by step, and the live log

- **Claude, step by step** shows one short bubble per step, written in first person. Only **THINKING** and **SAYS** bubbles are Claude's own words. The others ("I'm reading login.js to understand it.") are sentences the dashboard builds from the tool call Claude made; they are not a view into its reasoning. The newest bubble is on top and glows; older ones slide down and dim, and the last twelve are kept. Colors tell the kind: violet dashed for **thinking** (Claude Code's summaries of the model's reasoning, which arrive when each stretch finishes), blue for actions, gold for file changes, red for a failed step, green for done and amber when it needs your answer. Your own prompt is not repeated here. The action wording is rewritten by fixed rules, with no AI call; thinking summaries and replies are Claude's own words, shown as written. To get the summaries, Pulse starts Claude with `--thinking-display summarized`; set `PULSE_NO_THINKING=1` to turn that off.
- The **live log** below it is a card for each step: a coloured badge (READ, EDIT, RUN, SEARCH, WEB, HELPER, ASK), a live timer on running steps, a result (✓ time, or ✗ with the real error), the `+added −removed` size of an edit, and quick reads grouped into one card.

## Usage, coach, last turn and alerts

- **Your usage:** how much of your 5-hour and weekly limits is used and left, a countdown to each reset, your pace over the last hour (an estimate) and how old the reading is. The figures are the ones Claude Code sends; they appear only for Claude subscribers, after the first reply.
- **Coach:** up to three tips with a ready-made prompt, such as when your limit is running low or a request was very short. **Put in Claude's box** types it into the terminal but never sends it. These are fixed rules with no AI calls.
- **Last turn:** time, files changed, commands and output tokens for the request that just finished.
- **Alerts:** a chime, a glowing border and, if you're looking elsewhere, a Windows notification when Claude finishes or needs you. Notifications use fixed words only.

On the right are also **Files**, **The change** (what was edited), **Commands** and **Connections**.

## The Flow Map

Under the terminal, a flat map puts Claude in the middle with you, the model, your files, the terminal and the web around it. The layout is fixed: nothing to drag or zoom. The orb that is working **glows and grows** while the others dim, and **a pulse travels along the line between them**, with a soft ring when it lands. Every pulse comes from a real event; when nothing is happening only a slow ring turns around Claude.

![The Flow Map during the sample session: a pulse travels from Claude to Files, and the bubble says Claude is changing src/login.js](docs/screenshots/flow-map.gif)

- A **pop-up bubble** sits right above the You orb, always in the same place. It says what Claude is doing and why it matters, in the same colour as the orb it is about, and stays until the next step. Failures show red, questions amber and the finish green.
- The last file or command shows under the orb it went to. Counters show how often each orb was used for this request, with a red count for failures. With Windows animation effects off, orbs light up without moving pulses.

- **Gold** currents are your words and edits, **blue** are reads, **crimson** are commands, and a command comes back **green** if it worked or **red** if it failed (with the real error).
- **Your stack** appears beside Files, detected from your project's own files: a `wrangler.jsonc` means Cloudflare, `package.json` means Node, a `migrations` folder or `.sql` file means a database. The marker list is one editable file, [`server/stack-markers.json`](server/stack-markers.json).
- **Stuck detection** tells you when Claude is going in circles: the same command failing 3 times, one file changed 4 times for one request while commands keep failing, or you asking for the same thing 3 times (in at least four words). It suggests a short nudge, and **Type it** types that into the prompt box. It never presses Enter for you.
- **Expand** (or F10) fills the screen for demos.
- **The cat** lives in the timer box. It hunts one thing for each real step (mice, fish, butterflies, birds or yarn, one kind per session), meets a failure with trouble, freezes with a ! when Claude needs you and cheers when it finishes. When Claude is idle it washes, stretches or plays, and it naps only after you have been away two minutes. It never rests while Claude works. It is only ever driven by real events.

Around the tiles, a dim violet current is decoration only and means nothing. Brighter, colored currents follow real steps. The **Electricity** button switches between Off, Subtle, Normal and Intense.

## The token activity instrument

Top right, beside the NOW banner: a gauge and a 60-second oscilloscope that show at a glance whether Claude is pouring out tokens or barely moving.

![The stream view, replaying the bundled real recording](docs/screenshots/token-instrument-stream.png)

*A replay of `demo/token-demo.jsonl`, a real Claude Code run with the paths and prompt replaced.*

- **Gauge:** a fixed 0 to 300 tokens per second scale (square-root, so slow output still moves the needle). Quick to rise, slow to fall. A red mark holds the peak. When there is no reading, the needle parks on **OFF**, below zero, and the readout is a dash.
- **Scope:** the last 60 seconds. A gap means no reading, never zero. The strip along the bottom shows what was happening. A diamond marks each finished request with its exact output.
- **State:** Generating, Waiting for model, Waiting on tool, Running command, Waiting for you, Idle, or No telemetry. Each has its own colour.
- **Expand** fills the window. **Hide** folds it to one line.
- **Clicks:** optional Geiger-counter sound that follows the live rate. Off until you turn it on.

### Where each number comes from

| Reading | Source | How far to trust it |
|---|---|---|
| Now, peak, average (tokens per second), this turn | Claude Code's own "↓ N tokens" counter, read from the terminal screen | **Estimate** (marked ≈) |
| Last request and session: input, output, cache read, cache write | The `usage` block Claude Code writes to its transcript when a request ends | **Exact** (marked EXACT) |
| 5-hour and 7-day plan use, context window | Claude Code's status line feed | As reported by Claude Code. **N/A** when it sends none |

What to know about the estimate:

- It measures **visible generation activity**: how fast Claude Code's counter climbs. It is not a measure of the model's computing or intelligence.
- At the end of real test runs the counter was **8% to 23% below** the exact output (≈1.1k against 1,432; ≈4.6k against 4,990; ≈419 against 532).
- Above 999 the counter moves in steps of 100, so the rate is worked out over two to three seconds.
- Claude Code sometimes snaps the counter forward by hundreds of tokens at once. Those count toward **This turn** but never toward speed, because when they were produced is unknown.
- **Peak** and **average** cover the time since this window's terminal (or replay) started. The average leaves pauses out.
- The counter's format belongs to Claude Code and can change in any release. If it can't be read, the instrument says **No signal**. Tested with Claude Code 2.1.332.
- Only the terminal inside this window is measured, even with **All sessions** on.
- **Session** adds up each request in this session's transcript once, including helpers. A resumed session includes its earlier turns. A second model such as the advisor is listed separately. Requests Claude Code doesn't write to the transcript aren't counted.

The plan figures come from a silent status line that Pulse adds **to its own terminal only** (`claude --settings`); your settings files are not changed. If you already have a status line, Pulse leaves it alone and those figures show N/A. They appear only for Claude subscribers, after the first reply.

The instrument makes **no API calls of its own** and uses no paid service. It reads only what Claude Code already shows and writes locally.

### Showing it on a livestream

Click **Stream view** to get its address. It looks like `http://127.0.0.1:47821/stream#k=…`: the part after `#k=` is its own key, and the address without it is refused. It is the instrument and nothing else. In OBS, add a **Browser** source with that address, for example 1280 × 720. It reconnects by itself when the dashboard restarts. If its key is refused, it says so and stops trying, instead of reloading.

| Add to the address | Effect |
|---|---|
| `?compact=1` | Only the state, gauge, three figures and scope, as large as possible |
| `?hide=limits` | Leaves your plan and context percentages off the screen |
| `?bg=clear` | Transparent background around the panel |
| `?sound=1` | Starts with clicks on. In OBS, also tick **Control audio via OBS** |

Join options with `&`, for example `/stream?compact=1&hide=limits`.

**What the stream view can receive** is limited by the server, not hidden by the page. It has its own token, and its connection is only ever sent numbers and fixed phrases: no prompts, file names, commands, output, paths or credentials. Nothing it sends is acted on. This covers the stream view only. If you capture the main Pulse window, viewers see everything in it.

To rehearse without spending anything:

```
pulse --replay demo/token-demo.jsonl --speed 1
```

Then open `/stream`. Readings are worked out on the recording's own clock, so `--speed 4` plays faster but shows the same numbers. A **REPLAY** badge stays on screen. New recordings include token readings and usage counts, never plan percentages. Older recordings (such as `demo/sample-session.jsonl`) still play, and the instrument says they have no token data. Quiet gaps longer than three seconds are shortened.

## Never a blank moment: the NOW banner

While Claude Code shows a fun word like "Flummoxing…", nothing is frozen. A banner above the terminal always says **what is happening**, a **live clock**, **what it is waiting for**, and **what that is doing**:

- **Thinking:** waiting for Anthropic's model. The banner shows the real number of tokens received (read from the terminal's own status line), and dots stream from an **Anthropic** node into Claude at the real token rate. If no new tokens arrive for 20 seconds, it says so, and says "possibly network or overload", not "frozen".
- **Reading, searching, editing, a web fetch or a helper:** the node doing the work beats, and the banner names the file or task.
- **Running a command:** it names the command and counts up. Claude Code does not share a command's live output, so that is all anyone can honestly show.
- **Waiting for YOU:** amber and pulsing. Typing in the dock's terminal clears it.

### Try it without spending anything

```
pulse --replay demo/sample-session.jsonl
```

plays a sample session (hand-written, not recorded) through the same pipeline. Run it from the cloned folder after installing. To save your own: `pulse --record my-session.jsonl`, then replay it with `--replay my-session.jsonl --speed 2`.

A recording keeps only the terminal started by this dock (not other Claude windows) and leaves out what Claude *read* and the transcript path. It still contains your prompts, file names, commands and edit snippets (long ones are clipped), so read it before you share it.

## Connections

On Windows, a **Connections** panel shows which outside addresses the terminal's Claude process, and anything it starts, is connected to right now. It checks about every 2 seconds, so very short connections can be missed. It does not guess where a server is.

## MCP servers

The **MCP** button in the top bar shows how many MCP servers the tab you are looking at has connected, for example **MCP 3/5**. Its light turns red if one failed or dropped, amber if one is connecting or needs you to sign in, green if all are fine, and gray if there is nothing to report. Click it to open a small window, which you can move, resize, collapse and close. It remembers its place and size, and **Esc** closes it.

Each server shows its own light and a word for its state:

| Light | State | What it means |
|---|---|---|
| Green | Connected | The session reported it connected. |
| Amber | Connecting | The session is still connecting. |
| Amber | Sign-in needed | The server needs you to sign in. |
| Red | Failed | The session could not connect, with a short error. |
| Red | Disconnected | It was connected and has dropped. |
| Gray | Disabled | Turned off, or not approved for this folder. |
| Gray | Configured | Listed in a config file, but this session has not reported it. |
| Gray | Unknown | Seen (used, or found by the separate check), with nothing saying whether it is connected. |
| Gray | Stale | The session ended, or the report came from an earlier run. |

Each row can also show:
- where the server is configured (your account, this folder, the project's `.mcp.json`, a plugin or a claude.ai connector);
- how it connects;
- how many tools it has;
- when it was last reported.

There is a search box and a filter. When a tool on a server starts, its row lights up briefly. That shows the server was **used**; it is not a health check.

**Where the states come from.** Claude Code records each session's MCP state in that session's transcript, and the dashboard already reads those transcripts. It reads this one, so each tab shows its own session. Two tabs with a server of the same name each keep their own state.
- This transcript format is not documented by Anthropic and may change. If it does, servers show as **Unknown**, never as Connected.
- A server that is only configured, or was only used, is never shown as Connected.
- A configured server that the session never reports stays **Configured**.
- The dashboard never signs in, reconnects or types into your terminal. Use `/mcp` in the terminal for that.

**Run separate check** (two clicks) runs `claude mcp list` once.
- It asks no model and uses no tokens.
- It does start each configured server briefly, which is why it never runs by itself.
- Its answer is about this folder right now, not about the session in the tab, so it is shown separately and labelled "Not this session".

The window shows only server names, scope, transport, tool counts and short cleaned errors. It never shows addresses, headers, environment values, commands, arguments or tool inputs.

## How it works

Claude Code can run a small script (a *hook*) before and after each thing it does. Pulse installs a hook that sends a copy of each event to a tiny server on your own computer. The page turns those events into plain sentences and draws them. The terminal in the middle is the real `claude`, started in a pseudo-terminal and streamed to your browser with [xterm.js](https://xtermjs.org).

The hook only reads. It never changes what Claude does, and if Pulse isn't running it exits quietly.

## Good to know

- **Windows only, so far.** Windows is what has been tested. The Connections panel and Windows notifications are Windows features.
- **Pulse does not promise savings.** It shows you what Claude is doing so you can spot waste yourself. It has not measured how many tokens that saves.
- **Some features cost tokens.** The summary card asks Claude to end each final reply with two short headings and a few bullets, which adds a few output tokens to every final reply, and the thinking summaries are an option Claude Code sends. The **Where it went** card shows the real token counts, and the summary card has an on/off switch. Everything else (the step-by-step wording, coach, alerts, warnings and the map) uses fixed rules and no AI calls.
- **Warnings start in "Silent trial".** The big red screens and the pace card are off until you set Warnings to On. In the trial, the dashboard only records what it would have shown, on your computer.
- **A dropped page does not end Claude.** If the dashboard's connection drops, Claude keeps running and the page reconnects by itself. Closing the black window or stopping the server ends Claude.
- **It stops itself when unused.** With no page open and Claude idle for 15 minutes, Pulse exits (set `PULSE_IDLE_STOP_MIN`, `0` turns it off). Why it last stopped is noted in `stop-reasons.log` in the settings folder, with no prompt or screen text.

## Safety model

Pulse gives a web page control of a terminal that can run commands, so it is strict:

- Listens on `127.0.0.1` only, and only answers requests whose `Host` is that address on its own port (blocks DNS rebinding).
- The WebSocket only accepts the exact page origin, and the page must present a secret token that is minted fresh each run.
- The hook endpoint needs a separate secret stored in `~/.pulse/runtime.json`, and rejects any request that carries an `Origin` header (so a web page cannot post fake events).
- Pages are sent with `X-Frame-Options: DENY` and a strict Content-Security-Policy, so another site cannot frame it.
- Up to six terminals, one per tab. Closing the page does not end them: open the dashboard again and every tab comes back. With no page open and nothing happening for 15 minutes, the dashboard stops itself and ends them.
- A page sees only this dashboard's own sessions unless you press **All sessions**. The server enforces this: other windows' events are never sent to a page that has not asked for them.
- Event text is drawn with `textContent`, never as HTML.
- The stream view has a separate key that can only receive instrument readings. It stays the same between runs, so an OBS source keeps working. It cannot see events or touch the terminal.
- The **summary card** needs one added instruction on the terminal Pulse starts, described in [The summary card](#the-summary-card). The card's text comes from the same transcript as the thinking panel and has the same limits: dock page only, never the stream view, a recording or a notification.
- **Coach**, **Last turn** and **Alerts** are fixed rules over what Pulse already sees: they make no AI calls. Notifications carry fixed words only.
- To read exact usage, Pulse opens the transcript of its own terminal's session (only files inside Claude Code's projects folder) and keeps the numbers and a hashed request id. From the same file it takes Claude's thinking summaries and reply text for the **Claude, step by step** panel. That text is held in memory, shown only on the dock page, and never sent to the stream view or saved in a recording. To get summaries, Pulse starts Claude with `--thinking-display summarized`; set `PULSE_NO_THINKING=1` to turn that off.
- From the status line feed it keeps only the plan and context figures. Both are dropped to those fields on arrival.
- If `ANTHROPIC_API_KEY` or `ANTHROPIC_AUTH_TOKEN` is set, the terminal keeps it, and the dashboard prints a note there, because Claude Code may then bill the API instead of your subscription. Set `PULSE_STRIP_API_KEY=1` to leave the keys out. The **Check servers** probe always runs without them; it only lists servers.
- For the Connections panel (Windows only, while the terminal is running), Pulse runs `netstat -ano` and lists process IDs with PowerShell. To put names on addresses, it also makes DNS lookups for a [fixed list of hostnames](server/connections.mjs) (Anthropic, Claude, GitHub and the npm registry), refreshed about every 5 minutes. It does not send your connection list or session events anywhere.
- It is not meant to be exposed beyond your own machine. Do not put it behind a tunnel or reverse proxy.

## Tests

```
npm test
```

Covers the plain-English narrator, the security checks, the real hook and status line scripts, and the settings installer. For the instrument: token measurement, rate maths (including two recorded real runs), idle behaviour, missing telemetry, what the stream view can receive, and replay at different speeds. The terminal tests use `node` as a stand-in for `claude`, so they cost nothing.

## Troubleshooting

| What you see | What to try |
|---|---|
| Nothing moves when Claude works | Run `npm run setup -- --write`, then restart Pulse |
| "Could not find claude on your PATH" | Install Claude Code, then open a new terminal window |
| "Another window already has the terminal" | Close the other Pulse window, or use that one |
| "Port 47821 is in use" | Close the other program, or set `PULSE_PORT` (the older `CLAUDE_GLASS_PORT` still works) to another number |
| Usage shows no figures | They arrive after the first reply, for Claude subscribers only. If you have your own status line, Pulse leaves it alone |
| No summary card | Check the reply ends with the two headings. A reply you interrupt has no summary |

Closing the browser page leaves the Claude sessions running; open the dashboard again to get them back. Closing the black window ends every session running in it.

## Contributing and security

See [CONTRIBUTING.md](CONTRIBUTING.md). To report a security problem, see [SECURITY.md](SECURITY.md).

## License

MIT. Not affiliated with or endorsed by Anthropic. "Claude" and "Claude Code" are trademarks of Anthropic.

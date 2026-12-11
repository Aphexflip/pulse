# Changelog

## 0.3.0 (not released yet)

### Removed
- **The phone and car remote view** (gateway, publisher, remote page and its demo) is now a separate side project. Pulse is the desktop dashboard only. The OBS stream view stays.

### Changed
- **Renamed to Pulse.** The command is now `pulse`, the shortcuts are `bin\start-pulse.cmd` and `bin\demo-pulse.cmd`, the hook is `hooks/pulse-hook.mjs` and new installs keep their settings in `~/.pulse`. Everything from before still works: the `claude-glass` command and shortcuts, hooks installed under the old name (setup moves them), `CLAUDE_GLASS_*` variables and an existing `~/.claude-glass` folder.
- **API keys are no longer removed by default.** The terminal keeps `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` and shows a note that the session may bill the API. `PULSE_STRIP_API_KEY=1` restores the old behaviour. Claude Code decides how it signs in.
- **A calmer Flow Map.** Each step is one pulse travelling along a straight line, with a soft ring when it lands. The lightning bolts, spark bursts, screen shake, emoji icons and the dotted line from the bubble are gone. File names show under the orb they went to, not over Claude. The same events drive it as before. The lightning on panel edges is unchanged and still follows the Electricity button.

### Added in the Pulse work
- **A one-time star card.** After your third finished reply in a live session, a small card asks "Enjoying Pulse?" with **Star on GitHub** and **No thanks**. It appears once, ever, never in a replay, and nothing is offered for a star.
- **MCP servers window:** the MCP button in the top bar shows how many MCP servers the tab's session has connected. It opens a small window you can move, resize and collapse, listing each server's state in words: connected, connecting, sign-in needed, failed, disconnected, disabled, unknown or stale. It also shows provider badges, search, a filter, and a brief pulse when a tool uses a server. States come from the session's own reports; configured or used is never shown as connected. An optional separate check (`claude mcp list`) runs only when you click twice.
- **Configured is its own state:** a server listed in a config file that this session has not reported now shows as **Configured** instead of Unknown. Neither counts as connected.
- **Honest labels:** the step panel now says which bubbles are Claude's own words (THINKING, SAYS) and that the dashboard writes the rest.
- **Display fixes:** the header shows the current name, the demo flow maps are no longer stretched when a card changes height, and two cut-off captions are readable.

### Changed in the Pulse work (provisional name)
- **Shown name:** pages, titles and the console say **Pulse**. The command, the settings folder and older settings are unchanged, so nothing needs reinstalling.
- **Settings by environment:** `PULSE_PORT`, `PULSE_HOME`, `PULSE_IDLE_STOP_MIN` and the other `PULSE_*` names work; the older `CLAUDE_GLASS_*` names still do.
- **Each tab has its own token meter:** the live rate, scope trace, context gauge and token totals belong to the tab you look at. One tab finishing no longer zeroes another's rate. Plan limits are still shared.
- **Other windows stay private:** a page gets other Claude Code windows' events only after you press All sessions. The server enforces it.
- **Big tool results no longer lose a step:** the hook sends no tool results (only whether they failed) and clips long text, so a step can no longer stay "running" forever after a huge file read.
- **Stream view:** a refused key now says so and stops, instead of reloading every 5 seconds.
- **Faster start:** the check for the thinking option no longer freezes the dashboard while it waits, and it is remembered per Claude Code version.
- **Bounded memory:** every list the server keeps has a ceiling, so a dashboard left on for days stays small.
- The flashing-colours switch on the Warnings card is now labelled **Flashing**.

First version under the name **Claude Glass** (earlier names: cockpit and codedock).

### Added
- **Tabs:** one dashboard can run up to six Claude sessions side by side. Press + above the terminal to start another, click a tab (or Alt+1 to Alt+6) to switch, and x closes one. Each tab has a dot: blue while Claude works, amber when it needs you, green when it finished. The timer, the memory gauge and the connections list follow the tab you are looking at. The step panel, the flow map, the files list and the token totals combine all tabs. Reloading the page brings every tab back.
- **A cat that lives in the timer box:** it roams the whole box and hunts one thing for each real step Claude takes (mice, fish, butterflies, birds or yarn, one kind per session), meets a failure with trouble, freezes with a ! when Claude needs you and cheers when it finishes. When Claude is idle it washes, stretches, chases its tail or plays, and it naps only after you have been away two minutes. It never rests while Claude works, and move the mouse over it and it follows.
- **Claude, step by step:** the thinking panel is now Claude talking you through each step in first person and plain words, one bubble per step. The newest is on top with a glow and a NOW tag, the older ones slide down and dim, and the last twelve are kept. Colors show the kind: violet dashed thinking, blue actions, gold file changes, red failures, green done, amber when it needs you. Your own prompt is not repeated here. The wording is rewritten by fixed rules, with no AI call.
- **A dropped page no longer ends Claude:** if the dashboard's connection drops, Claude keeps running. The page reconnects by itself with the same key and gets its screen back (a waiting permission question included). While it is cut off it looks dead: grey and dim, with a red banner saying what to do. Closing the black window or stopping the server still ends Claude.
- **Idle stop:** a Claude Glass nobody is watching and Claude is not using stops itself after 15 minutes (set `CLAUDE_GLASS_IDLE_STOP_MIN`, `0` turns it off). It never stops while a page is open or Claude is working.
- **Stop-reason diary:** `stop-reasons.log` in the settings folder notes starts, signals, page close codes, errors and the terminal's exit code. It never holds prompt or screen text.
- **Red warnings and a pace card:** with warnings set to On, a large red screen for a nearly full chat memory or plan limit, a repeated request or a failure loop, and a card that says how to slow down when the 5-hour limit will not last. A new Warnings card has the mode (Off, Silent trial, On), a pulsing switch, the trial record and sample previews.
- **Silent warning trial:** on by default, the dashboard notes what its new usage warnings and pace levels would have shown, without showing them. The record stays on this computer (`trial.jsonl` in the settings folder) and holds only fixed words, a few numbers and a hashed session id.
- **Where it went:** the measured tokens for each request (new input, written, saved context reused and stored, helpers, other models, model calls), and an on/off switch for the summary card with its extra token use stated.
- **Flow Map (flat, fixed):** Claude in the middle with orbs around it, lit by real activity only. The orb that is working glows and grows while the others dim; lightning, bursts, file and command tags and use and failure counts all come from real events. Nothing to drag or zoom. A pop-up bubble right above the You orb, always in the same place, says what Claude is doing and why it matters, with a dashed line to the orb it is about, and stays until the next step. Failures show red, questions amber and the finish green. It replaces the flat map and an earlier 3D version.
- **Summary card:** when Claude finishes, what you need to do and what it did, in plain English. Failed steps are flagged from Claude Code's own events.
- **Claude's thinking** panel: thinking summaries, replies and each step, newest first.
- **Your usage** card with reset countdowns and pace.
- **Coach**, **Last turn** and **Alerts**, using fixed rules and no AI calls.
- **Token activity instrument** with a private stream view for OBS.
- **Electrical effects:** a faint idle current, brighter colored currents that follow real activity, and pulses between related tiles. Off, Subtle, Normal and Intense settings; reduced motion is respected.
- **Context battery** on the activity meter. At 80% it suggests `/clear` (it never runs it), and clearing sets off a short discharge.

### Changed
- A new top row and a glass look.
- The Flow Map shows directional electric currents instead of moving dots, with matching line icons.
- Timers and token counts say what they measure. The activity meter has more room, side-panel text is larger and explanations moved to hover tips.
- The command is `claude-glass`. Environment variables start with `CLAUDE_GLASS_`, and settings live in `~/.claude-glass`.
- Node 22 or newer is required.

### Fixed
- Setup now reads a Claude Code settings file that was saved with a byte order mark (Notepad does this) instead of refusing it.

### Security
- No secret key in served pages, full paths for Windows tools, safer message handling, and hooks that stay quiet once Claude Glass has closed.

### Upgrading
Run `npm link` and `npm run setup -- --write` again. Setup replaces the old hooks. Copy the stream view address into OBS again.

## 0.2.0
- The Flow Map, stuck detection, the NOW banner, the card log and the Connections panel.

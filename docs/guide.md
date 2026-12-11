# User guide, test procedure and FAQ

For the Claude Code dashboard in this repository. The [README](../README.md) has install steps and technical detail.

## How to use it

1. **Open it.** Run `pulse` in your project folder. On Windows you can also drag a project folder onto `bin\start-pulse.cmd`. Double-clicking that file starts Claude in the dashboard's own folder.
2. **Type in the middle.** It is the real Claude Code terminal. Answer questions and permission requests there.
3. **Watch what's happening.** The banner above the terminal says what Claude is doing and whether it is waiting for you.
4. **Read the Summary card** when Claude finishes. Start with "What you need to do". Claude writes this card, so it can be incomplete or wrong.
5. **Finish.** Closing the window ends the Claude session inside it.

| Part | What it tells you |
|---|---|
| Claude, step by step (left) | One bubble per step, newest on top. THINKING and SAYS are Claude's own words; the dashboard writes the others from Claude's actions |
| Live log (left, below) | One card per step, with the result |
| Flow Map (under the terminal) | A flat map: pulses between Claude and you, the model, your files, the terminal and the web. The working orb glows, and a bubble above You says what Claude is doing |
| Token meter (top right) | Estimated output speed, exact totals after each request, and how full the chat's memory is |
| Usage and Coach (right) | Plan limits, and tips that need no AI calls |

| Button or key | What it does |
|---|---|
| Alerts | Turns the chime, glow and Windows notification on or off |
| Electricity | Switches between Off, Subtle, Normal and Intense |
| All sessions | Also shows Claude Code sessions from other windows |
| Focus mode / F9 | Fades the side windows |
| Expand on the Flow Map / F10 | Makes the map fill the screen |
| Stream view | Opens the meter on its own, for OBS |

## Test procedure

Allow about 30 minutes. Parts A and C use a little of your plan. Part B makes no AI calls.

**How to record results:** open your checklist file in Notepad. Change `[ ]` to `[x]` for a pass, then save. If something fails, leave it unticked and write one line under it: what you did, what you expected and what you saw. If you couldn't try it, write `skipped`. Take a screenshot with Win+Shift+S, and check it for private information before sharing.

### Before you start

1. Close any dashboard window that is already open.
2. Make an empty folder to test in, such as `glass-test` on your Desktop. Tests then can't change real work.
3. Drag that folder onto `bin\start-pulse.cmd`.

### Part A: live tests

Type each request into the terminal in the middle.

| # | Do this | It passes if |
|---|---|---|
| 1 | Look before typing | The banner says "Idle" |
| 2 | `Create a file called hello.txt with three short lines.` | The banner changes while Claude works. Steps appear in the live log and on the Flow Map. Files and The change show the new file. A permission request shows "Waiting for YOU" |
| 3 | Wait for it to finish | "Done. Your turn." appears, with a Summary card and Last turn figures |
| 4 | `Read hello.txt and tell me what it says.` | The old card clears. The step-by-step panel says "I'm reading hello.txt", and the banner names the file |
| 5 | `Run this exact command: node -e "process.exit(1)". Do not fix anything.` | The command shows as failed and the card has a red warning |
| 6 | `Ask me one question about my favorite color before doing anything.` | It is clear that Claude needs your answer. Note what the banner says |
| 7 | `Think carefully: what are three ways to improve hello.txt? Do not edit it.` | A long think shows a counting NOW box. THINKING and SAYS lines appear if Claude produces them. A very quick answer may skip the box |
| 8 | Send `check it` | The Coach shows a tip about short requests, with no more than three tips in all |
| 9 | Click **Put in Claude's box** | The text appears in the terminal but is not sent. Clear it |
| 10 | After a reply, look at the usage card | It shows limits and reset countdowns, or says why it can't |
| 11 | Switch to another window while Claude works | You get a chime when it finishes. If you allowed notifications, you also get a Windows notification |
| 12 | Type `/clear` | The memory battery on the meter resets, with a short discharge effect. With Electricity off, expect no effect |

### Part B: looks and controls

Close the window. In a terminal opened in the dashboard's folder, run:

```
pulse --replay demo/token-demo.jsonl --speed 1
```

This plays a recording. For a wider mix of steps, use `demo/sample-session.jsonl`, which has no token data.

- [ ] Each Electricity setting looks different, and Off stops the electric effects.
- [ ] Bright currents follow steps. The faint violet idle current is clearly different from real activity.
- [ ] Text is easy to read and nothing overlaps, both maximized and in a smaller window.
- [ ] The meter moves and a REPLAY badge stays on screen.
- [ ] Focus mode (F9) and map Expand (F10) turn on and off.
- [ ] Stream view opens and shows only the meter.
- [ ] In Windows Settings > Accessibility > Visual effects, turn off Animation effects, then reload. Motion is reduced. Turn the setting back on afterward.

You don't need to fill the chat's memory to test the 80% `/clear` suggestion. That would use much of your plan. Note it as not hand-tested.

### Part C: setup and shortcut

- [ ] The desktop shortcut opens the dashboard.
- [ ] Closing the window and opening it again works.
- [ ] Opening a second window while one is running gives a clear result and doesn't break the first.

A first-time install is best tested on another PC or user account, following the README.

### When you're done

Send the failed lines and any screenshots to whoever is fixing the dashboard. After a fix, repeat the failed test and test 2.

## FAQ

**What is it?**
A dashboard around the real Claude Code terminal that shows in plain English what is happening.

**Is it made by Anthropic?**
No. It is not affiliated with or endorsed by Anthropic. "Claude" and "Claude Code" are Anthropic's trademarks. The product name may change.

**What do I need?**
Node 22 or newer and Claude Code. Windows is the tested system. This is an early version.

**Does it use more of my plan?**
It can. It asks Claude to end replies with a short summary, which uses a little more output. Set `PULSE_NO_SUMMARY=1` to turn that off. The meter, Coach and Alerts make no AI calls.

**Is my data sent anywhere?**
The dashboard runs on your own computer and doesn't send your session events or connection list anywhere. Claude Code still talks to Anthropic as usual. On Windows, the Connections panel does DNS lookups for a fixed list of hostnames. See the README's Safety model.

**Can it run commands?**
The terminal in it is real, so Claude and you can run commands there under Claude Code's permission rules. Don't expose the dashboard to a network or tunnel.

**Is what I see the model's full thinking?**
No. The panel shows summaries that Claude Code provides, along with replies and steps.

**Are the numbers exact?**
Live token speed is an estimate. Totals marked EXACT come from Claude Code's record of a finished request. A dash, N/A or No signal means there is no reading.

**Why is there movement when nothing is happening?**
The faint violet current is decoration. Brighter colored currents follow real steps.

**Why are there no usage figures?**
They appear for Claude subscribers after the first reply. If you already have a custom status line, the dashboard leaves it alone.

**Nothing moves when Claude works. What now?**
In the dashboard's folder, run `npm run setup` to preview the change, then `npm run setup -- --write`. Restart the dashboard.

**Is it safe to show on a livestream?**
Use the Stream view, which receives only numbers and fixed phrases. Add `?hide=limits` to hide plan and memory percentages. Capturing the main window shows everything in it.

**How do I remove it?**
Run `npm run setup -- --remove --write`, then `npm unlink -g pulse`.

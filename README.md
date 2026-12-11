<div align="center">

<img src="plugin/.claude-plugin/icon.png" width="96" alt="Agent Office logo: a red pepper">

# Agent Office 3D

**A Claude Code plugin (also for Codex CLI) that gives every sub-agent a desk in a 3D office.**
Watch them work, see your containers fail, walk in and read their screens.

![Claude Code plugin](https://img.shields.io/badge/Claude_Code-plugin-e0a03a)
![Codex CLI plugin](https://img.shields.io/badge/Codex_CLI-plugin-10a37f)
![Node 18+](https://img.shields.io/badge/node-18%2B-3b82c4)
![Windows · macOS · Linux](https://img.shields.io/badge/Windows%20·%20macOS%20·%20Linux-supported-2f9e64)
![License MIT](https://img.shields.io/badge/license-MIT-7c4dff)

[Documentation](https://surfingweb.github.io/Agent-Office/) · [Install](#install) · [Codex CLI](#use-with-codex-cli)

<img src="docs/office.png" alt="Top view of the 3D office with Manager, Flutter, Backend, QA, DevOps and ML rooms" width="100%">

</div>

## What it does

- **Every sub-agent gets a room.** When Claude delegates work, the agent walks to its desk and every `Edit`, `Bash` or `Read` shows up as a speech bubble.
- **Your project decides the team.** `/agent-office:setup` reads the repository and creates one agent per area — Flutter, backend, DevOps, QA… The building grows a furnished room for each one.
- **Errors have a severity.** Every log line, failed tool call and container state is graded *minor*, *moderate*, *major* or *critical*. Agents, desks, monitors and lists take that colour, and from the level you choose the agent panics — red alarm light, siren on the server rack, a trip to the lounge. A line that repeats is grouped into one entry with a counter and raised one level.
- **Stopped containers send agents to the lounge.** When a Docker container exits, crash-loops or turns unhealthy, its agent sits on the sofa until the service is back.
- **It tells you when Claude is waiting.** When Claude needs your OK for a tool or asks you a question, that agent raises a hand under an amber ring, the panel shows who is waiting, a soft chime plays and the browser tab says *(1) Waiting for you*. With several sub-agents running, the hand goes to the one whose tool call is blocked (the panel says so when it can't be sure). Turn on desktop alerts in Settings to get a system notification when the office is in the background.
- **Nothing is lost when you reload.** The office server keeps the last 12 hours of events in memory, so a page you open or reload shows who is still waiting, today's timeline and stats, without replaying old alarms or sounds.
- **It notices agents that went quiet.** An agent that should be busy but has sent nothing for 4 minutes gets a muted *no activity 6m* label: a long build, or a command or session that hung. An agent waiting for you is never flagged.
- **A timeline of the day.** The Events tab opens with who worked when, where the errors and the waits for you fell (last hour, 4 hours or today). Click a moment to jump the feed there. Each agent's card shows today's stats: time working, tool calls, files changed, tasks done and errors.
- **Record and replay.** The record button saves everything from now until you stop as a file; Settings › Recordings saves the whole session so far, or opens a recording to play it back. A recording holds your prompts, commands and file paths, so share it only with people who may see them.
- **All your projects at a glance.** Press <kbd>A</kbd> for a card per running office: who is working, who is waiting for you, errors in the last hour and the last activity. Click a card to open that office.
- **Click anyone to see their work.** The camera glides to the agent and the panel shows their task, the tools they called, the files they touched and their recent activity. Press <kbd>F</kbd> to keep the camera on them.
- **A panel that stays out of the way.** Team, Events and Services tabs; the event feed has search, filters by agent and level, and a pause button. Press <kbd>H</kbd> to hide the panel and <kbd>?</kbd> for every shortcut.
- **Boss mode.** Press <kbd>B</kbd>, walk through the office in third person, stand at a desk and press <kbd>E</kbd> to read that agent's terminal.
- **Claude Code and Codex in one office.** Run both on the same project and each agent wears a **CLAUDE** or **CODEX** tag, so you see which tool is doing what.
- **Day and night.** One click switches the office between a sunny day and a lamp-lit night, in every office on this computer at once.
- **Works on a narrow screen.** Below 600 px wide the panel becomes a bottom sheet with larger touch targets. (The office only listens on this computer, so a phone can't reach it over the network.)

<table>
<tr>
<td width="50%"><img src="docs/severity.png" alt="Agents coloured by error severity, with the Settings panel open"><br><sub>Error severity: settings and colours by level</sub></td>
<td width="50%"><img src="docs/terminal.png" alt="Boss mode with an agent's terminal open"><br><sub>Boss mode: reading the backend agent's terminal</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/flutter-room.png" alt="Inside the Flutter room with a device lab"><br><sub>The Flutter room, built by <code>/agent-office:setup</code></sub></td>
<td width="50%"><img src="docs/night.png" alt="The office at night with lamps on"><br><sub>Night mode</sub></td>
</tr>
</table>

## Install

You need [Claude Code](https://claude.com/claude-code) and **Node.js 18 or newer**. Nothing else — the server uses only Node's standard library and the 3D interface ships prebuilt.

Inside Claude Code:

```
/plugin install agent-office --marketplace surfingweb/Agent-Office
```

Or from your terminal:

```bash
claude plugin marketplace add surfingweb/Agent-Office
claude plugin install agent-office@agent-office
```

## Quick start

1. Open Claude Code in your project:
   ```bash
   cd my-project
   claude
   ```
   The office server starts on its own when the session starts.
2. Run `/agent-office:office` — it opens the office in your browser (usually `http://127.0.0.1:4777`). Switch the panel to **Live**.
3. Run `/agent-office:setup` — Claude reads your project, writes the agents and the office builds their rooms.
4. Give Claude work as usual, for example *"ask the flutter agent to build the login screen"*, and watch the agent walk to its desk.

### Try it without Claude

```bash
git clone https://github.com/surfingweb/Agent-Office
cd Agent-Office
node plugin/office/ctl.mjs start
```

Open `http://127.0.0.1:4777`. The office opens in **Live** mode and waits for Claude; switch the panel to **Simulation** for a pretend team with staged errors and container crashes (or open `http://127.0.0.1:4777/?mode=sim`). In Simulation, type `flutter` into **Settings → Add a teammate** to watch a new room being built. Stop it with `node plugin/office/ctl.mjs stop`.

## Use with Codex CLI

The plugin also runs under OpenAI's [Codex CLI](https://developers.openai.com/codex), which has its own [hooks](https://developers.openai.com/codex/hooks) (on by default). You need Node.js 18 or newer here too.

```bash
codex plugin marketplace add surfingweb/Agent-Office
codex plugin add agent-office@agent-office
```

Then start `codex` in your project and open `/hooks` once: Codex skips plugin hooks until you review and trust them. The office server starts with the next session. Open `http://127.0.0.1:4777`; the office opens in **Live** mode.

- Shell commands and file edits appear as speech bubbles. When a command's last lines contain an error (`Error:`, `FAILED`, a stack trace…), the agent panics.
- Sub-agents walk to their desks with the task they were given and back to the lounge when they finish. Custom agents in `.codex/agents/*.toml` get their own rooms, just like `.claude/agents/*.md`; sub-agents without a role use the **helper** room.
- **Both at once.** Claude Code and Codex can work on the same project at the same time. Each session's calls stay with its own agents, and once Codex shows up every agent gets a **CLAUDE** or **CODEX** tag (the premium office too, with *LIVE · CLAUDE CODE + CODEX* in the top bar). A Claude-only office looks exactly as before.
- The slash commands above are for Claude Code. In Codex, open the address yourself, or run `node <plugin folder>/office/ctl.mjs start --open`.
- Codex does not run hooks for hosted tools such as web search, so those calls don't show up. Codex reports no exit code to hooks, so a failed command is recognised by its output.
- Like with Claude, the office spends **no model tokens**: the hooks only post to the local server.

## Commands

| Command | What it does |
|---|---|
| `/agent-office:office` | Starts the server if needed and opens the office in your browser |
| `/agent-office:doctor` | Explains why the office doesn't open: server, port, address, Docker |
| `/agent-office:setup` | Reads the project, writes `.claude/agents/*.md` and `.agent-office.json`, builds the rooms |
| `/agent-office:office-watch <agent> <command…>` | Runs a command and streams its output to an agent |
| `/agent-office:office-stop` | Stops this project's office (`--all` stops every office) |
| `/agent-office:premium <pack folder>` | Builds the premium office from your own Synty POLYGON Office pack (see below) |

## Keyboard shortcuts

Press <kbd>?</kbd> in the office for this list. Shortcuts are off while you type in a field and in boss mode, which has its own keys.

| Key | Action |
|---|---|
| <kbd>1</kbd> – <kbd>9</kbd> | Jump to a room: 1 is the manager, then the team's rooms, then the lounge and the meeting room |
| <kbd>0</kbd> | Back to the overview |
| <kbd>[</kbd> <kbd>]</kbd> | Previous / next agent |
| <kbd>F</kbd> | Follow the selected agent with the camera |
| <kbd>/</kbd> | Search the events |
| <kbd>H</kbd> | Hide or show the panel |
| <kbd>A</kbd> | All offices on this computer |
| <kbd>T</kbd> | Timeline and events |
| <kbd>N</kbd> | Day / night |
| <kbd>M</kbd> | Mute alarms |
| <kbd>C</kbd> | Cinema camera: drifts around and flies to whoever is busy |
| <kbd>B</kbd> | Boss mode (below) |
| <kbd>Esc</kbd> | Close a popup, then stop following, then deselect |

## Premium office

The free office is drawn in code. The premium office is a full building with real 3D furniture and animated people, built on **your own computer** from the **Synty POLYGON Office** asset pack (paid, you buy it once) with Blender (free) and, optionally, 11 free Mixamo animations. The pack never goes into this repository or anywhere else.

**[Step-by-step guide → PREMIUM.md](PREMIUM.md)**: what to buy and download, what the files look like, and the Mixamo settings.

Short version: install the plugin, put the pack zip in Downloads, open Claude Code and paste:

```text
Build my premium Agent Office. My Synty POLYGON Office zip is in Downloads and my Mixamo clips are in Downloads/mixamo. When it's built, open the office.
```

Claude runs `/agent-office:premium`, which finds your files, converts them in about a minute and opens the office.

The premium office also shows when Claude is waiting for you: the agent waves, its label turns amber and its status reads *Needs your OK*, and the wait comes back after a reload. Custom looks (below) apply to the free office only, because the premium office's people are the pack's own characters.

## Boss mode

| Key | Action |
|---|---|
| <kbd>B</kbd> | Enter boss mode (you appear next to the entrance) |
| <kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> / arrows | Walk, relative to the camera |
| <kbd>Shift</kbd> | Run |
| Mouse drag / wheel | Turn and zoom the camera |
| <kbd>E</kbd> | Open the monitor you're standing at |
| <kbd>Esc</kbd> | Close the monitor, then leave boss mode |

Every desk's monitor shows its agent's latest log lines and turns red when the agent panics. The DevOps monitoring wall lists every service; the meeting-room screen shows the whole event feed. Agents greet you as you pass — the ones in trouble tell you what broke. Boss mode needs a keyboard.

## What the office watches

### Claude Code

Hooks report prompts, tool calls and sub-agents: `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `SubagentStart`, `SubagentStop`, `Stop`, `StopFailure`, `SessionEnd`, `Notification`. `Notification` is how the office knows Claude is waiting for you: a permission prompt or a question raises a hand, the quieter "waiting for your next message" only shows on the agent's label, and any other notification is just logged. The hook only reads these events and never answers a prompt. The hook script waits at most about a second and always exits successfully, so Claude is never slowed down — even when the office is closed.

### Codex CLI

The same hook script runs under Codex with `--codex` (see [Use with Codex CLI](#use-with-codex-cli)). It listens to `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `SubagentStart`, `SubagentStop`, `Stop`, `Interrupt` and `SessionEnd`, and turns them into the same office events. It prints nothing, because Codex would add hook output to the model's context.

| Codex | In the office |
|---|---|
| shell commands (`Bash`) | speech bubble with the command; an error in the last lines of output makes the agent panic |
| file edits (`apply_patch`) | `Edit` / `Write` bubble with the file name |
| MCP and other local tools | bubble with the tool name |
| `spawn_agent`, then `SubagentStart` / `SubagentStop` | the sub-agent walks to its desk with its task, then back to the lounge |
| `wait_agent`, `send_message` and the other agent-control tools | nothing (they are plumbing, not work) |
| `Interrupt` | the manager stops |

### Docker

If `docker` is on your `PATH`, every container that runs while the office is open is tracked and its logs are followed. A container belongs to an agent by, in order:

1. `containers` in `.agent-office.json` (a compose service name like `api` also matches `shop-api-1`)
2. a role name inside the container name (`shop-flutter-web` → `flutter`)
3. its kind (`api`, `db`, `worker` → backend · `web`, `next` → frontend · `nginx`, `redis`, `grafana` → devops)

No Docker? Everything else keeps working.

### Terminal commands and log files

Run a command through the wrapper — output still appears in your terminal:

```bash
node <plugin folder>/office/run.mjs --agent flutter -- flutter run
```

`/agent-office:office-watch flutter flutter run` does the same from inside Claude. Each line is graded by [severity](#error-severity); a non-zero exit is *major*. Log files are listed in `.agent-office.json`.

## Error severity

The server grades every line before the office sees it. The rules are in `plugin/office/severity.mjs` and covered by `node --test plugin/office/severity.test.mjs`.

| Level | Colour | When |
|---|---|---|
| Info | ![](https://img.shields.io/badge/-%20-64748B) grey | ordinary log lines, 2xx / 3xx / 404 access log |
| Minor | ![](https://img.shields.io/badge/-%20-EAB308) yellow `#EAB308` | warning, deprecated, retrying, timeout, 4xx other than 404 |
| Moderate | ![](https://img.shields.io/badge/-%20-F97316) orange `#F97316` | one ERROR line, a caught exception, a failed tool call, one 5xx |
| Major | ![](https://img.shields.io/badge/-%20-DC2626) red `#DC2626` | Traceback, unhandled exception, `SomethingError:` / `SomethingException:`, container `unhealthy`, a command exiting non-zero |
| Critical | ![](https://img.shields.io/badge/-%20-7F1D1D) blood red `#7F1D1D` | FATAL, PANIC, CRITICAL, OOMKilled, segfault, container exited with an error or restarting 3+ times in 3 minutes, database auth errors (`password authentication failed`, `role … does not exist`), `ECONNREFUSED` to a database |

- **Repeats.** The same line (timestamps, numbers and ids removed) seen 5 times within 2 minutes moves up one level. It stays one grouped entry with a counter, so a Postgres FATAL every 10 seconds shows as one critical row `×12`, not a flood.
- **Recovery.** A container that comes back `up` clears its problem. A log problem that has not repeated for 2 minutes steps down one level every 20 seconds until it is gone, and the agent returns to work.
- **"0 errors", "no errors found", `error_handler`** and similar are not errors.

### Settings

Open **Settings** (the gear in the office panel):

| Setting | Options | Default |
|---|---|---|
| Panic threshold | Minor · Moderate · Major · Critical — from this level the agent panics: red light, siren, lounge | Major |
| Colour mode | **By status** — bubbles, desk lamp, monitor, Services and Events in the level's colour · **Red only** — like before: red from the threshold, nothing below | By status |
| Sound | Off · Major · Critical | Critical |
| Events feed (in the **Events** tab) | All · Minor+ · Moderate+ · Major+ — hide lower levels | All |

Your choice is saved in this browser. A project can set its own defaults and rules in `.agent-office.json`:

```json
{
  "severity": {
    "panicAt": "major",
    "sound": "critical",
    "colorMode": "status",
    "feedMin": "minor",
    "rules": {
      "critical": ["payment gateway down"],
      "ignore": ["/api/extension/commands/next"]
    }
  }
}
```

`rules` takes regular expressions per level (`critical`, `major`, `moderate`, `minor`, `info`) and `ignore` for lines the office should never show. Without a `severity` key everything works with the defaults above. The top of the panel counts active problems by level: **● 2 critical ● 1 major ● 4 minor**.

## Configuration

`.agent-office.json` in your project root is optional — `/agent-office:setup` writes it for you.

```json
{
  "team": [
    { "id": "flutter", "name": "Flutter" },
    { "id": "backend" },
    { "id": "devops" }
  ],
  "containers": { "api": "backend", "redis": "devops" },
  "ignoreContainers": [],
  "logs": [{ "path": "logs/api.log", "agent": "backend" }],
  "allContainers": false,
  "docker": true
}
```

The team comes from `team` in this file, otherwise from your project's `.claude/agents/*.md`, otherwise the three agents the plugin ships (`backend`, `frontend`, `devops`). Changes are picked up within two seconds: new roles get a room and walk in through the front door.

### Custom looks

Each team member is a person with a generated name and look. Give a team entry a `look` to make it someone you know (every field is optional; anything invalid falls back to the generated look):

```json
{ "id": "routing", "name": "Sam · Routing",
  "look": { "name": "Sam", "skin": "fair", "hair": "dark", "style": "short", "beard": "mustache",
            "top": "plaid", "shirt": "#8b2f2f", "shirt2": "#f0ebe0" } }
```

| Field | Values |
|---|---|
| `name` | The person's first name (the entry's `name` stays the role on the room sign) |
| `skin` | `fair` `light` `tan` `olive` `brown` `deep`, or a `#hex` colour |
| `hair` | `black` `dark` `brown` `auburn` `blond` `gray` `red` `white`, or `#hex` |
| `style` | `short` `side` `long` `curly` `buzz` `bun` `ponytail` `bald` |
| `beard` | `full` `mustache` `goatee` (mustache and chin) `none`; `true` / `false` also work |
| `beardColor` | Like `hair`; defaults to the hair colour |
| `glasses` | `true` / `false` |
| `top` | `tee` (default), `plaid` (long sleeves, `shirt2` is the line colour) or `suit` (`shirt` is the jacket, `tie` the tie) |
| `shirt` `shirt2` `tie` `pants` `shoes` | `#hex` colours |

| Environment variable | Default | Meaning |
|---|---|---|
| `AGENT_OFFICE_PORT` | `4777` | First port to try; the next 13 are fallbacks |
| `AGENT_OFFICE_AUTOSTART` | `1` | Set to `0` to stop the server starting with each session |
| `AGENT_OFFICE_RUN_DIR` | `~/.agent-office/run` | Where running offices record their address, and their logs |
| `AGENT_OFFICE_IDLE_MINUTES` | `120` | An office with no browser open and no events for this long stops; the next prompt starts it again (`0` = never) |
| `AGENT_OFFICE_DEBUG` | — | Print every event the server receives |

### Day and night

Pick **Day** or **Night** in Settings or press <kbd>N</kbd>. The choice, like the chime switch, is shared by every office on this computer (it is kept in `prefs.json` in the run folder, `~/.agent-office/run`). The office never looks up your location and makes no requests to outside services (apart from loading its fonts).

### What the office keeps

Each office keeps its recent events (the last 12 hours, at most 3,000 events) **in memory only**, to show a page that opens or reloads what happened before. Nothing is written to disk, and it is gone when the office stops. A page left in Simulation mode counts as an open office, so the server does not stop itself for being idle while you watch the demo.

## Troubleshooting

**The office doesn't open / the panel says "Server not found".**
Run `/agent-office:doctor` in Claude (or `node plugin/office/ctl.mjs doctor`). It checks which address answers, whether port 4777 is free, taken or reserved by Windows, shows the server log and tells you what to do.

The server is built to find a working address by itself: it listens on `127.0.0.1` (also `[::1]`), and if port 4777 is taken by another program or reserved by Windows (Hyper-V, WSL and Docker reserve port ranges) it moves to 4778, 4779 … 4790, then any free port. The address it picked is saved in `~/.agent-office/run/servers/<project hash>.json` (readable only by you), and the hooks and commands find it from there. `/agent-office:office` always prints the address in use plus an alternative (`localhost`).

**Several projects at once.**
Each project gets its own office on its own port (4777, 4778, …), and a project's hooks only ever post to that project's office. `node plugin/office/ctl.mjs status` lists every running office; the office panel has a switcher when more than one is running. An office stops by itself after 2 hours with no browser open and no activity; `/agent-office:office-stop --all` stops them all at once.

**`Cannot find module …ctl.mjs`.**
Check the path is relative to where you are. Inside the repository folder it's `node plugin/office/ctl.mjs start` (on Windows `node plugin\office\ctl.mjs start`).

**A console window flashes every few seconds on Windows.**
Fixed in 1.1.1. Stop the old server (`node plugin\office\ctl.mjs stop`), then reinstall the plugin:
```
claude plugin uninstall agent-office@agent-office
claude plugin marketplace update agent-office
claude plugin install agent-office@agent-office
```

**I want a fixed port.**
Set `AGENT_OFFICE_PORT` before starting Claude; the server tries that port first and the next ones after it.

**A container is mapped to the wrong agent.**
Add it to `containers` in `.agent-office.json`.

## How it works

```
Claude Code / Codex hooks ──┐
docker ps / logs ───────────┼──> plugin/office/server.mjs (127.0.0.1:4777) ──SSE──> 3D office in your browser
run.mjs, log files ─────────┘
```

The server also answers `GET /summary` (this office's status, for the *All offices* view) and `GET/POST /prefs` (the shared Day/Night and chime). Like every other address, they accept requests only from this computer.

```
app/      React + Three.js (React Three Fiber) source of the office
plugin/   the plugin: hooks (Claude Code: hooks.json, Codex: codex.json), agents, commands, server and the built UI
test/     tests for the Codex adapter
docs/     documentation site (GitHub Pages) and screenshots
```

## Develop

```bash
cd app
npm install
npm run dev                         # interface with hot reload at http://localhost:5173
node ../plugin/office/server.mjs    # in a second terminal
npm run build                       # writes the production interface to plugin/ui — commit it

cd ../premium-app                   # the premium office (needs your converted models for anything but the UI)
npm install && npm run build        # writes plugin/ui-premium — commit it
claude plugin validate ../plugin
node --test ../test/codex.test.mjs ../plugin/office/severity.test.mjs   # adapter and severity tests
```

Load your working copy without a marketplace: `claude --plugin-dir ./plugin`.

To publish the documentation site, enable GitHub Pages: **Settings → Pages → Deploy from a branch → `main` / `/docs`**.


## License

[MIT](LICENSE)

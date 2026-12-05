# Compatibility

Moonlet reads what Claude Code, Codex and Grok Build already publish: their hook events, Claude Code's status line, and Claude Code's and Codex's session logs. It never reads login files and never calls an agent's servers. This page records exactly what Moonlet depends on, the versions it was verified against, and how to check a new version.

Grok Build is the app called Cursor until 30 November 2026. Its folders, commands and field names still say `cursor`.

## Verified versions

| Agent | Version | Verified | Where it's recorded in code |
| --- | --- | --- | --- |
| Claude Code | 2.1.329 | 27 November 2026 | `TESTED_CLAUDE` in `src-tauri/src/agents.rs` |
| Codex | 0.173.0-alpha.4.1 (its app) and CLI 0.166.0 | 3 December 2026 | `TESTED_CODEX` in `src-tauri/src/agents.rs` |
| Grok Build | 3.32.10 | 27 November 2026 | `TESTED_CURSOR` in `src-tauri/src/agents.rs` |

The Agents page compares the installed version with these and says when it differs. A newer agent usually keeps working (hooks are versioned interfaces); **Test connection** confirms it.

### What was verified

All three agents were run for real in a throwaway project, with hooks connected at project level (never in the user's global settings):

- **Claude Code**: session start, prompt, tool use, a permission request held by Moonlet and answered from the orb (Approve ran the command; Deny reached the model as "Denied from Moonlet" and nothing ran), finish, and session end. Cost computed from the transcript matched Claude Code's own `total_cost_usd` exactly ($0.0137557, Haiku 5.5 with one-hour cache writes).
- **Codex**: session start, prompt, tool use, finish and session end; plan limits and plan type from the session log. Cost computed from the log's token totals matched list prices exactly ($0.0747552, GPT-6.2 Astra with cached input).
- **Grok Build**: a real Grok Build agent run recorded every hook payload (session start, prompt, tool use, thinking, reply, stop, and an automatic follow-up turn). A turn replayed through `moonlet.exe hook cursor`, piped through PowerShell 5.1 and 7 the way Grok Build runs hooks, became a session with the project, the reply as its summary, the model, the turn's tokens and the 7-day meter; connecting kept another tool's hooks in the same file untouched.
- **Status line**: a Claude Code status payload produced plan limits on the orb and was passed through to the original status line command.

## What Moonlet depends on

### Claude Code

| Interface | Used for |
| --- | --- |
| Hooks in `~/.claude/settings.json` (or `CLAUDE_CONFIG_DIR`): `SessionStart`, `UserPromptSubmit`, `PostToolUse`, `PermissionRequest`, `Stop`, `SessionEnd` | Session states, summaries, approvals, working time |
| Hook input fields: `session_id`, `hook_event_name`, `cwd`, `transcript_path`, `source` (SessionStart), `prompt`, `tool_name`, `tool_input`, `last_assistant_message` | What each card says |
| `PermissionRequest` output: `{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}` (or `deny` with a `message`) | Answering from Moonlet |
| Status line input: `session_id`, `model.id`, `cost.total_cost_usd`, `rate_limits.five_hour` and `seven_day` (`used_percentage`, `resets_at`) | Exact cost and plan limits (Pro and Max plans) |
| Transcript lines (`type: "assistant"`, `message.id`, `message.model`, `message.usage` with `cache_creation.ephemeral_5m_input_tokens` and `ephemeral_1h_input_tokens`) | Tokens by model. Usage repeats once per content block, so it is counted once per `message.id` |

Claude Code runs hook commands through Git Bash (or `sh`), so the command is a quoted path: `"C:/…/moonlet.exe" hook claude`.

### Codex

| Interface | Used for |
| --- | --- |
| Hooks in `~/.codex/hooks.json` (or `CODEX_HOME`): `SessionStart`, `UserPromptSubmit`, `PostToolUse`, `PermissionRequest`, `Stop`, `Interrupt`, `SessionEnd` | Session states, approvals, working time; `Interrupt` marks a turn you stopped |
| Same hook input fields as above, plus `model` | The model, before the log names it |
| Session log `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`: `turn_context.payload.model`; `event_msg` of type `token_count` with `info.total_token_usage` (`input_tokens` including `cached_input_tokens`, `output_tokens`) and `rate_limits` (`primary` and `secondary`: `used_percent`, `window_minutes`, `resets_at`; `plan_type`) | Tokens by model, plan limits, plan type |

Things specific to Codex that matter:

- **Codex runs a new or changed hook only after you trust it once**, in Codex: type `/hooks`. Trust is pinned to the hook's exact definition, so moving Moonlet (which rewrites the command) asks for it again. Moonlet tells you this after connecting and never trusts hooks on your behalf.
- **On Windows, Codex runs hooks through PowerShell (`pwsh -NoProfile -Command`) or `cmd /C`, and its escaping breaks any quote in the command** ([openai/codex#38168](https://github.com/openai/codex/issues/38168)). Moonlet's Codex command therefore has no quotes: `C:\…\moonlet.exe hook codex`, using the short 8.3 path when the real one contains spaces.
- Codex names its session log only when the first turn starts, so a log can appear a few events into a session. A session Moonlet saw start (`source` is `startup` or `clear`) is read from its first line; a resumed, forked or already-running one is read from where it is, so earlier work is never counted twice.
- `SessionEnd` and `Interrupt` hooks may take at most three seconds.
- Codex asks for approval only in its interactive mode. `codex exec` always runs with approvals off, so its sessions never raise `PermissionRequest`. Tested: an interactive session's request appeared on the card, Approve on the card answered it, and Codex ran the command without asking in its own window.

### Grok Build

| Interface | Used for |
| --- | --- |
| Hooks in `~/.cursor/hooks.json`, a flat list per event (`{"version":1,"hooks":{"stop":[{"command":"…","timeout":10}]}}`): `sessionStart`, `beforeSubmitPrompt`, `postToolUse`, `afterAgentResponse`, `subagentStart`, `subagentStop`, `stop`, `sessionEnd` | Session states, summaries, working time, tokens, helpers |
| Hook input fields: `session_id` (same as `conversation_id`), `hook_event_name`, `workspace_roots` (as `/c:/…` on Windows), `model` and `model_id` (`default` is Auto), `prompt`, `tool_name` and `tool_input`, `text` (afterAgentResponse), `status` (`completed`, `aborted`, `error`) | What each card says; a stopped or failed turn isn't a finished task |
| `stop` and `afterAgentResponse` also carry `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens` for the turn. Not in Grok Build's docs; found by recording a real run. `input_tokens` is the whole prompt, cached reads included (verified: it stays near the context size while the cached part varies), so Moonlet subtracts them. Cache writes are taken to be included too and subtracted when they fit; if they can't be (more writes than prompt left), only the reads come off. Every recorded turn had no cache writes, so check this on a turn that has some | Tokens by model, the 7-day meter, costs at API prices |

Things specific to Grok Build that matter:

- **Moonlet uses only hooks that watch.** Grok Build's permission hooks (`beforeShellExecution`, `preToolUse` and the rest) run before every command, not only the ones Grok Build would ask you about, so a hook there would change how Grok Build behaves. Approvals stay in Grok Build, and its app's sessions never show as waiting (its terminal does say when it needs you).
- **Helpers.** `subagentStart` and `subagentStop` name the helper (`subagent_id`) and its chat (`parent_conversation_id`). A helper's own events come with a log in its chat's folder (`agent-transcripts/<chat>/subagents/<helper>.jsonl`), which is how they're told from a chat's; its own `stop` carries its tokens. Grok Build 3.32.25 also puts them on `subagentStop` behind a switch of its own (with `child_conversation_id`), so whichever comes first counts and the other doesn't. Read from the app's own code and tested with its field names; no real helper run was recorded yet.
- **`subagentStart` can refuse a helper.** Moonlet answers `{}` to it, as to every hook, which Grok Build takes as no opinion.
- **Every hook must print JSON.** Grok Build reads each hook's output as JSON; Moonlet's Grok Build hook always prints `{}` (or `{"continue":true}` for `beforeSubmitPrompt`) at once, whether or not Moonlet is running.
- **On Windows, Grok Build runs hooks through PowerShell** and pipes the event in, so the command has no quotes: `C:\…\moonlet.exe hook cursor`, using the short 8.3 path when the real one contains spaces. Grok Build reloads `hooks.json` the moment it changes and briefly holds the file, so Moonlet retries its write for up to a second.
- **Plan limits.** The week's limit comes from Grok's terminal when it's installed (the number its `/usage` shows; it reads your account itself) or from what the Grok Bot app last read. With neither, Moonlet shows the last seven days instead: real tokens and their value at API prices. Grok Build's own models (Auto, Composer) have no public price, so their tokens count but their cost doesn't.
- **Grok Build also runs Claude Code's hooks.** Its third-party import (Settings > Agents > Third-Party Imports, on by default) loads hooks from `~/.claude/settings.json`, so Moonlet's Claude Code hook fires for Grok Build chats too. Those events carry Grok Build's own fields (`workspace_roots`, `cursor_version`), which Claude Code never sends, so Moonlet drops them; the Grok Build hooks already report the chat. Verified on a real local turn with Grok Build 3.32.10 (Grok Build's copies use Grok Build's event names, such as `sessionStart`, and carry both fields).
- Grok Build's CLI fires only some lifecycle hooks; the editor fires them all.

## Opening a session

A click on a session (its card or its row in the panel) brings forward the window it runs in, the way you left it.

- **How Moonlet knows:** each hook is a child of the agent, so it works out where the agent runs and sends that with the event. First it looks for the agent's console window: a terminal's own window (Windows Terminal owns each tab's hidden console window, so this finds the terminal window). Otherwise it walks up its parent programs to the first one that shows a window: Grok Build, VS Code or another editor, the Claude app or the Codex app. When nothing above the hook shows a window, a background server ran it: Codex's CLI hands its sessions to a shared `codex app-server` that outlives any terminal, so Moonlet looks for the agent's own client instead, a process of the same program whose console sits in a terminal window, preferring the window titled with the project, else the newest client. It takes a few milliseconds, and only when Moonlet is running.
- **Which window:** the terminal's own window when there is one. For an editor, which opens one window per folder, the window titled with the project; otherwise the program's front-most window. It's restored if minimized.
- **When that window is gone:** the folder opens in the editor the session ran in (Grok Build or VS Code), or in the file browser when it ran in a terminal or a desktop app. A terminal's other windows are never guessed at, since they hold other tabs. When Moonlet never learned where a session ran, it opens in Grok Build for a Grok Build session and VS Code otherwise.
- **When it's worked out:** on a session starting, a prompt, a request and a turn ending; tool calls and replies skip it, so the hooks that fire most cost nothing extra.
- **Verified live (Windows):** Windows Terminal, a console window, the Claude app, VS Code (the right window of two), Grok Build (a real local session) and Codex in the ChatGPT app (a real session; the app runs hooks outside its sandbox, as children of `codex.exe` inside `ChatGPT.exe`).
- **Which tab:** Windows Terminal is asked for its tabs the way a screen reader asks (UI Automation). The chat's tab is the one with its console's title; when several have the same title, that console's title gets a mark nobody sees, for a moment, and is put back. Terminal and iTerm on a Mac go by the tab's device (`tty`), and WezTerm, kitty (with its `listen_on` setting), Konsole and tmux by their own commands. Verified live (Windows, 4 December): four tabs, two with the same title, seven clicks, each on the right tab in 112 to 160 ms.
- **Limits:** Windows doesn't let any app bring a window forward while the screen is locked. On macOS the app is brought forward (System Events, which needs macOS's one-time Automation permission; until then the folder opens), not a particular window.
- **Troubleshooting:** `moonlet host` prints where a session started from that terminal would be found; `moonlet host --focus` waits three seconds, then brings it forward. Every hook event leaves one line in `logs\hooks.log` in Moonlet's data folder: delivered, or why not.
- **Codex's empty environment (Windows):** Codex starts each hook with an empty environment and adds back a filtered copy of the session's, which leaves out `SystemRoot`. Without it Windows can't open any network socket (error 10106), so the hook couldn't reach Moonlet and every event from the ChatGPT app's Codex was lost silently. The hook now restores `SystemRoot` from Windows itself first (verified on 1 December: a hook started with no environment at all delivers).

## On macOS

- **Where a session runs** is the nearest app above the agent in the process tree, named by its app bundle (Terminal, iTerm, Visual Studio Code, Cursor, Claude, ChatGPT), because a main program's own name can be generic: VS Code's is "Electron". Tested against real `ps` output in `host.rs`.
- **Moonlet's own cards** read keyboard and mouse idle time from the system (`ioreg -c IOHIDSystem`) so they wait while you're away. Tested against real `ioreg` output in `system.rs`.
- **The interface** runs in the system's WebKit, so newer CSS has a plain fallback for Safari 15 (the newest on macOS 10.15, Tauri's minimum), and nothing relies on `structuredClone` or `requestIdleCallback` without a fallback. Shortcuts read ⌃ ⌥, and Settings says "Open at login". The hub uses the system's own close, minimize and zoom buttons at the top left, instead of the ones it draws on Windows. On battery, the orbits stay smooth: WebKit doesn't report battery state, so the lighter battery motion is Windows only.
- **Checked on 27 November:** every hub page, the celebration and the orb render in Playwright's WebKit (Safari 27.2) with no console errors and their animations running, and the core compiles for `aarch64-apple-darwin` with no warnings (`cargo check`, from Windows).
- **Not yet on macOS:** quiet during full screen (Windows only so far; quiet hours and Pause still apply). Bringing forward a particular window rather than the app needs macOS's Automation permission, as above.
- **Checked on a real Mac (GitHub's, 4 December):** the code tests, the app and its hooks, both shortcuts pressed for real, connecting and disconnecting, and turning to a chat's tab: in Terminal with another tab in front of it, and in tmux (its window, and the Terminal tab that shows it), with Terminal brought forward each time. iTerm is written and tested as code only. Those checks ran from inside Terminal, so the question macOS asks the first time Moonlet does it ("Moonlet wants to control Terminal") hasn't been seen.

## On Linux

- **Windows:** Moonlet runs as an X11 app everywhere, through XWayland on Wayland, because Wayland lets no app place its own window. It asks the desktop for its windows and brings one forward the way a taskbar does, so nothing else has to be installed.
- **Where a session runs** is the nearest program above the agent that shows a window, or a terminal or editor Moonlet knows by name (Wayland's own windows are out of any app's sight). Its tab: kitty (with `listen_on`), WezTerm, Konsole and tmux. GNOME Terminal and others have no way to be told a tab, so their window comes forward.
- **Clicks:** the desktop is told once which parts of the orb's window are clickable; everything else goes to what's behind it.
- **Shortcuts:** GNOME keeps Alt and the key above Tab for itself, so Moonlet takes Alt Q there. On Wayland an app's shortcuts only work while an X11 window is in front: in your desktop's keyboard settings, give a key of your own the command `moonlet chats` (your chats) or `moonlet hub`.
- **Moonlet's own cards** wait while you're away, and during full screen. On Wayland only GNOME says how long you've been away; elsewhere Moonlet takes you to be there.
- **Installers:** a `.deb`, an `.rpm` and an AppImage. An AppImage's hooks run the AppImage itself, so keep it where it is.
- **Checked on Ubuntu 22.04 (GitHub's, 4 December):** the code tests, the app with its real hooks, the orb shown, clicked and dragged, clicks passing through, the shortcuts pressed for real, kitty tabs, xterm windows and tmux windows gone back to, connecting and disconnecting, the `.deb` and AppImage installed and started, and a start on Wayland (Weston) (`.github/linux-check.sh`).
- **Not seen yet:** a real GNOME, KDE or Wayland desktop with a graphics card, WezTerm, Konsole, and the `.rpm`.

## Prices

Costs are computed when history is read, from stored token counts, so a price change or a newly priced model applies to past days too. Prices come from, in order:

1. Claude Code's own `total_cost_usd` for its sessions, when the status line is connected.
2. OpenRouter's public model list (`https://openrouter.ai/api/v1/models`), checked at most once a day.
3. LiteLLM's public price file, for models OpenRouter doesn't list.
4. The snapshot built into the app (`src-tauri/src/prices.json`).
5. For a model none of these know yet, the newest price in its family (marked provisional in the hub) until a list includes it.

Only the price lists are downloaded. Nothing about you or your work is sent.

## Checking a new agent version

1. Install the new version and run `moonlet status` to see what's connected.
2. In a scratch folder, connect at project level: `moonlet connect claude --project <folder>` (or `codex`).
3. Run a short task that needs a permission, for example asking the agent to write a file. Check the orb shows working, then a request card, then a finished card; approve once and deny once.
4. Compare the cost in History with the agent's own figure (`claude -p --output-format json` reports `total_cost_usd`; Codex's log has the token totals).
5. Look for new or renamed hook events in the agent's changelog and docs. If an event Moonlet uses changed, update `CLAUDE_EVENTS` or `CODEX_EVENTS` in `agents.rs`, and the readers in `usage.rs`.
6. Update `TESTED_CLAUDE` or `TESTED_CODEX`, and the table at the top of this page.
7. Disconnect: `moonlet disconnect claude --project <folder>`.

On start, Moonlet repairs its own hooks: it points them at the hook program and adds events a newer Moonlet listens to. It touches only its own entries, backs the file up first (the last ten backups are kept in Moonlet's data folder) and never edits a file it can't parse.

On Windows the hook program is a fixed copy of Moonlet in its data folder (`%LOCALAPPDATA%\app.moonlet\bin\moonlet.exe`), refreshed on every start, so the hook commands never change when Moonlet itself moves (an update, a reinstall, a development build). That matters because agents load their hooks when they start: Codex's background server can run for days, and Codex trusts each exact command once. A Codex that was already running when its hooks last changed hasn't loaded them, and Agents says so until it's restarted. On macOS the app stays in Applications and updates in place, so its own path is already fixed.

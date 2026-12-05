# Connection, real data and polish (2026-11-27)

Working plan for the overnight build. Kept up to date as steps land.

## Goals

1. Moonlet connects to Claude Code and Codex through their own hooks, and the orb and hub show real sessions.
2. Real stats replace the demo numbers, stored locally.
3. Approve from the card (opt-in per agent), open the project on click.
4. Image export from the share studio; single instance; start with Windows; global shortcuts; the remaining switches.
5. Tested end to end with real agent runs in a throwaway project (never the global configs).
6. Efficiency pass on a release build, then a thorough code review and cleanup.
7. Commit and push to a private GitHub repository, `moonlet-dev`.

## Decisions

- Hook command: the Moonlet executable itself, `moonlet.exe hook <agent>`. It reads the event from stdin, hands it to the running app over 127.0.0.1 (port and token in `ipc.json` in the app data folder), prints nothing unless it is answering a permission request, and always exits 0. If the app is not running it exits at once, so an agent is never held up.
- Claude Code runs hooks through Git Bash, so its command is a quoted path. Codex on Windows runs hooks through PowerShell or `cmd /C` and its escaping breaks quotes, so its command has none (the short 8.3 path when the real one has spaces). Found by testing; see `COMPATIBILITY.md`.
- Codex runs a new or changed hook only after you trust it in Codex (`/hooks`). Moonlet says so after connecting and never trusts hooks for you.
- The app owns the truth: sessions and stats live in Rust and are sent to both windows as events; the windows only render.
- Config edits: back up first (app data `backups/`), write atomically, keep key order, touch only entries whose command is Moonlet's. Disconnect removes exactly those. On start, Moonlet repairs its own entries (new location, newly supported events).
- Stats: daily rollups in `stats/days.json` (agent time by hour, sessions, tasks, tokens per model, approvals, projects, records). Costs are computed when read, so new prices apply to past days.
- Session logs are read incrementally. A session Moonlet saw start is read from its first line; a resumed or already-running one from where it is, so nothing is counted twice.
- Plan limits: Codex from its session logs; Claude Code from its status line (Pro and Max). The last reading is kept across restarts until each window resets.
- Comparisons use only published figures (Claude Code docs: about $13 per active day, 90% under $30), never other people's data.
- Tested versions are pinned in code and shown on the Agents page and in Settings; see `COMPATIBILITY.md`.
- Controls with nothing real behind them were removed rather than faked: crash reports, auto-updates, screen-sharing detection (folded into full screen), orb size.
- Ambient motion (orbits, glows, stars) runs on one 15 fps timer (`src/motion.ts`), never as infinite CSS animations: any running CSS animation keeps WebView2 drawing at the display's full rate (165 Hz here). Motion runs only while an agent works or waits, and in the hub only while it is in front.

## Steps

- [x] Hook client, local hand-off, event normalisation
- [x] Connect and disconnect (CLI and UI), status with versions
- [x] Sessions in Rust, events to both windows, widget on real data
- [x] Transcript reader: tokens, models, cost, Codex limits
- [x] Daily rollups and history; hub pages on real data (Overview, History, Agents, Settings)
- [x] Approvals from the card; open project on click
- [x] Image export (copy and save)
- [x] Single instance, autostart, global shortcuts (taken ones shown in Settings), always in front, snap, usage arcs, dim, quiet during full screen
- [x] End-to-end tests with real Claude Code and Codex runs in a temp project; costs match each agent's own figures exactly; approval from the card works for both agents (Codex in its interactive mode)
- [x] Release build: memory, CPU and GPU at idle; optimise
- [x] Code review and cleanup; docs (README, COMPATIBILITY)
- [x] git, private repo, push (first commit)

## Phase B: brand and launch kit (after the first push)

- [x] Logo: kept as the original black-and-white mark (planet with its moon), saved as an SVG master.
- [x] App icons (Windows .ico, macOS .icns, PNG sizes), tray icon, window icon, browser favicons, all from the original mark.
- [x] Wallpapers and a launch campaign (X and GitHub images that explain Moonlet), generated with the Codex CLI and iterated until consistent with the theme.
- [x] README and docs updated so it reads as a product.
- [x] Second commit and push.

Brand decisions:

- The logo stays the original one-colour mark, black and white only (`design/brand/mark.svg`; `src/brand.ts` draws the same shape in the app). The app icon is that mark in white on a black rounded square (`design/brand/app-icon.svg`), turned into every icon size with `pnpm tauri icon`.
- Images are made with the Codex CLI: the wallpapers (`wallpapers-prompt.md`) and the launch images (`launch-prompt.md`), which place real captures of the app from `design/campaign/inputs/`.

## Release build measurements

CPU as a share of one core, whole process tree (app plus WebView2), 165 Hz display.

| State | Before | After |
| --- | --- | --- |
| Idle, orb only | 1% | 1.4% |
| Idle, hub open | 25% | 2.2% |
| Agent working, orb only | 18.5% | 6 to 10% |
| Agent working, hub open and in front | 51% | 15 to 22% |
| Agent working, hub minimised | | 8% |

Hook to orb: about 60 ms.

## Price sources (no hand-kept tables)

1. Claude Code's own exact session cost, through its status line.
2. OpenRouter's public model list, checked at most once a day.
3. LiteLLM's public price file for models OpenRouter lacks.
4. The snapshot built into the app, for offline use.
5. An unknown model borrows the newest price in its family, marked provisional, until a list includes it.

## Naming

- Pages: Overview (now, today, this week), History (everything since you started), Agents, Settings.

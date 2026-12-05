# Moonlet design

Date: 2026-11-26
Status: agreed, prototype in progress

## What it is

A tiny always-on-top widget that shows what your coding agents are doing while they run in the background. It starts with Claude Code and Codex. Plain chat apps are out of scope.

It is meant to be open source on GitHub: source code for anyone to edit, plus downloadable installers on GitHub Releases.

## Goals

- Never in the way: a small orb you can drag anywhere, which expands only when you ask or when something happens.
- Very light: event-driven, close to 0% CPU when idle, no network calls.
- Premium and distinctive: one strong visual idea (the orb), everything else quiet.
- Easy to connect: one click per agent, one click to disconnect.
- Windows and macOS from the same code.

## Statuses

Four statuses, shared by both agents.

| Status    | Comes from                         | On the orb                        |
| --------- | ---------------------------------- | --------------------------------- |
| Working   | prompt sent                        | dot orbits                        |
| Needs you | approval requested                 | dot stops and pulses              |
| Done      | agent stopped                      | dot settles, ringed               |
| Idle      | Done was seen, or 10 minutes passed | dot dims                          |

- Session ended: the dot leaves the orbit.
- Safety net: a Working session that is silent for 30 minutes becomes Idle (crashes and rate-limit errors do not always send a stop event).

## Look: the Orbit direction

- Collapsed: a small matte orb. Inner orbit = Claude Code sessions, outer orbit = Codex sessions. They turn in opposite directions, like an orrery.
- Each orbit track doubles as that agent's 5-hour usage: the bright arc is what is left.
- Hover: a short label slides out ("1 needs you, 2 working").
- Notifications: cards slide out of the orb, newest on top, older ones stacked behind with depth. Hovering fans the stack open. After a few seconds they fold back into the orb and leave a count badge.
- Click the orb: it morphs into the panel. The panel lists sessions per agent, with usage rings (inner 5-hour, outer weekly).
- Follows the system light or dark theme.
- Motion: springs for everything the user triggers; the orbit is the only ambient motion, and it stops when nothing is working. Reduced-motion settings are respected.

### Tokens

| Name      | Dark      | Light     | Use                              |
| --------- | --------- | --------- | -------------------------------- |
| Basalt    | `#1B1C20` | `#F6F6F4` | orb and panel surface            |
| Slate     | `#26282E` | `#ECECE9` | raised rows, buttons             |
| Moonstone | `#9EA3AE` | `#6B6F78` | rings, secondary text            |
| Paper     | `#ECEDEF` | `#1E1F23` | primary text                     |
| Ion       | `#7AA7FF` | `#2F6FE4` | Working                          |
| Solar     | `#FFB547` | `#C77800` | Needs you                        |
| Lichen    | `#8FD6A0` | `#2E8A4A` | Done                             |

Type: Mona Sans (variable, bundled locally), tabular figures for numbers. No monospace labels, no all caps.

### Logos

Official marks identify sessions, both on transparent backgrounds: the Claude symbol (from claude.ai) and the Codex cloud-and-prompt logo (from the official Codex desktop app). Files and sources live in `src/assets/brands/` with a `NOTICE.md`. They are used unmodified and never more prominent than Moonlet's own name. The app's own name and icon are ours. The README states the project is not affiliated with Anthropic or OpenAI.

Before the first public release, request written permission from both companies (OpenAI's terms ask for it at partnercomms@openai.com). If either declines, swap that mark for a neutral glyph.

## Companion app (hub)

Moonlet works like Wispr Flow: one small app with two faces.

- Opening Moonlet shows the hub window and the orb.
- Closing the hub with X only closes the hub. The orb keeps running, and Moonlet stays in the system tray (Windows) or menu bar (macOS).
- Reopen the hub from the tray icon, from the orb's right-click menu, or by launching Moonlet again (single instance, so it just brings the hub back).
- Quit Moonlet from the tray menu or the hub: this closes everything.
- The hub window is destroyed when closed, not hidden, so only the orb uses memory while you work.

Hub sections, small and minimal:

- Agents: Claude Code and Codex with their logos, status (connected, not connected, not installed), Connect and Disconnect, and the opt-in "approve from Moonlet" switch.
- Appearance: theme (system, dark, light), orb size, show usage arcs.
- Notifications: how long cards stay, quiet while screen sharing, sound.
- Shortcuts: toggle the panel, go to waiting, rebindable.
- General: start with Windows or macOS, automatic updates, version, link to GitHub.

The hub uses the same visual language as the orb: same surfaces, type and motion.

## Behavior details (agreed 2026-11-27)

- Smart direction: the orb remembers which screen corner it is closest to. Cards and the panel always open away from that corner (toward the middle of the screen). Near the bottom, cards stack upward and the panel header sits at the bottom next to the orb.
- Dragging: picking the orb up folds everything into it (panel closes, cards fold). On drop it snaps to the edge if close (24px gap) with a spring glide, and only then do cards re-emerge, facing the new direction. Nothing flips while open.
- The open panel sits 8px around the orb; its corner radius is the orb's 24 + 8 = 32, so the curves are concentric.
- Layout grid in the panel and cards: icons start at 16px, text at 40px, right-aligned values end 16px from the edge. Header row is 64px, vertically centered on the orb.
- Surfaces are lightly see-through (about 90%). Real frosted blur is not available for a shaped, animating widget on Windows.
- No keyboard-shortcut hints in the panel until shortcuts exist; they will live in the hub.
- Long text never wraps: project names, branches, commands and summaries truncate with an ellipsis on one line; times on the right always stay whole. Cards show only the agent logo, not the agent's name.
- Waiting times are calm and minute-level ("waiting", then "waiting 2m"); no ticking seconds.
- Agent sections fold: click the header (chevron) to hide its sessions; folded, it shows one tiny status dot per session. The choice is remembered. Each section shows four rows, then "Show N more". Approvals stay pinned above, whatever is folded.
- Brand: no wordmark in the header. A slim footer at the far end from the orb holds the "moonlet" wordmark (Mona Sans at its widest, small planet-and-moon mark in the icon column) and the settings button, like the name on a watch dial. Full wordmark and app icon (double "o" drawn as planet and moon) to be designed with the hub.
- The orb (redesigned 2026-11-27): 56px. One meaning per element: moving moonlets are working sessions (evenly spaced, turning together, never overlapping); an amber moonlet stopped at the top of its orbit is a session that needs you; the center shows the most important thing (amber disc with a count when sessions need you, green check for finished work not yet seen, a calm pearl otherwise). Idle and finished sessions draw nothing on the orb. No corner badge, no dial marks, no stars. Geometry on a 48 grid: center 5.6, inner orbit 10.6, outer orbit 17.6, moonlets 2.4, so gaps are an even 2.2 to 2.6. A soft ambient glow behind the orb: blue while working, amber when needed.
- Shadows: one soft, diffuse shadow per surface plus a hairline edge. Light theme uses one cool neutral family; amber is #E08A00, not brown.
- Desktop window: one fixed size (400 x 680 logical), opening toward the middle of the screen; clicks pass through its empty parts (cursor checked 60 times a second when near, rarely otherwise). Never resized while visible, because a web view shows its old frame at the new size for a moment. Dragging is done in Rust (moves the window with the cursor until the button is released). Switching corners happens behind a 70ms fade with a soft landing. Moonlet re-asserts always-on-top every 1.5s.
- Layout is verified by a scripted check (all four corners, normal and very long content, cards, stack, panel, footer, folding): 936 measurements, zero failures on 2026-11-27.

## Delight details

Small, rare moments; nothing runs while idle.

- Launch: a moonlet takes one fast extra lap when its session starts working (including right after Approve).
- Approve sends the card back into the orb; Deny slides it away.
- Completion: a green ripple from the moonlet and one glint of light around the orb's rim.
- Night sky: six tiny stars between the orbits twinkle only while something is working.
- Pearl rim: a faint moonlight-to-lilac sheen on the orb's edge.
- Sleep: when every session is idle the orb dims slightly; it wakes when work starts.
- Sound: two synthesized chimes (rising for "needs you", falling for "done"), quiet, can be turned off.
- Finished cards say how long the agent ran ("took 18m"). The panel and hover label show "N done today".

## Hub build (2026-11-27)

The hub is built into the app. Status:

- Window: a second Tauri window (`hub.html`, `src/hub/`), created when opened and destroyed when closed. Frameless with its own title bar (drag strip, minimise, maximise, close), 1180 × 860, minimum 1000 × 640, created hidden and shown once drawn (with a fallback so it can never stay invisible).
- Opens from: a left click on the tray icon, the tray menu, the panel's gear (on Settings), and the orb's right-click menu. Opening it again brings it forward (`hub:navigate` switches page).
- Tray menu: Open Moonlet hub, Show the orb (check), Pause notifications (30 minutes, 1 hour, until tomorrow morning, until turned back on, resume), Settings, Quit.
- Orb right-click menu (native): open or close the panel, open the hub, move to a corner, hide for an hour (comes back on its own), pause notifications, settings, quit.
- Preferences (`src/prefs.ts`) are shared by both windows through localStorage, so the orb follows Settings live: theme, corner (moves the orb; dragging it updates the setting), cards on or off, how long finished cards stay, requests wait until answered, sound on or off, quiet hours (silent), pause.
- Pages: Overview (live, today, this week), History, Agents, Settings (with the live preview), the share studio, first run. The drawing code is in `src/hub/viz.ts`; every value from data is escaped.
- Real data since the connection build (`docs/plans/2026-11-27-connection-and-polish.md`): one model (`src/hub/model.ts`) built from the core's history and live state; image export (copy and save); connecting agents from first run and Agents; always in front, snap, usage arcs, dim, quiet during full screen, start with Windows, export and reset of stats, shortcuts.
- Left out on purpose: video export, auto updates (no release channel yet), orb size, and quiet while screen sharing (Windows can't detect it reliably; full screen and presentations cover it).

## Hub design (draft 5, 2026-11-27, current)

Draft 5 keeps draft 4 below and makes it quieter and warmer:

- No decorative icons: tile labels are plain text, moments are set in type with a figure on the right (no coloured icon squares or gradient badges), no crowns, no icons on buttons.
- Agent logos are monochrome wherever they are small (session rows, limit rings, top projects); full colour only on the Agents page.
- Warmer neutral greys instead of blue greys; a faint warm moonlight in the hero; a human status line under the greeting ("One agent is waiting for you").
- Real moons everywhere moons appear: limb darkening, the near side's maria and bright craters, surface grain, a soft terminator, earthshine on the dark side. Today's moon wears an eclipse corona. Days without work are new moons.
- Plan value is a line of the month's work at API prices climbing past the dashed plan line, marked where it paid for itself.
- Screens: `design/screens/` (01 to 18: hub tabs, share studio and cards, first run, menus, and the widget states captured from the prototype).
- Icons came back where they help scanning: Moments, Records, Milestones, Settings section headers, menu items, the rank pill. Tile labels stay plain.

### Other tabs (draft 5)

Renamed on 2026-11-27: Today is now Overview, Activity is now History. Earlier drafts keep the old names.

- Activity: page-level period switch (week, month, all time). A six-month moon calendar (one real moon a day, fuller = busier, hover for the day). Since 2 June: hours, novels, tasks, and your library (one spine per 20 novels, by month). By agent split. Records with icons. Top projects. When your agents work (24 hours, night hours in blue, peak marked). Milestones as silver medals when earned, progress rings when not.
- Agents: one panel per agent, tinted with the agent's colour. Its own orbit from the orb in the corner (working moonlets circling, a waiting one stopped at the top). Today's figures. Right now: its live sessions with what each is doing, the waiting one first with Review. Today: a 24-hour strip of when it worked, with a mark at now. Its plan limit ring. Connection: every hook as a chip with a live dot, "All 5 hooks firing", and the file they live in. Per-agent switches. Sections line up across both panels whatever each agent is doing. Coming next: each wished-for agent as an empty orbit with a vote bar. Trust note.
- Settings (live): Appearance has a preview desktop where the orb moves to the chosen corner, changes size and theme, and its card opens away from the corner, exactly like the real one. "Send a test card" lands in the preview. Sound as a row of choices, quiet hours on a 24-hour bar with a mark at now, storage as a breakdown with the file path, About with the orb and update status.
- First run: welcome with the orb, three steps (connect, place your orb, all set), detected agents with Connect, and exactly which hooks connecting adds.
- Settings: Appearance (theme and orb size with live previews), Notifications (cards, duration, sound, quiet hours, screen sharing), The orb (snap, usage arcs, dim when idle, starting corner), Shortcuts, Data and privacy (local only, export, reset), About (version, updates, start with Windows).
- Menus: right-click the orb (open panel, open hub, move to a corner, hide for an hour, pause notifications with a submenu, settings, quit). Tray popover (live status, the request waiting for you with Review, open hub, show the orb, pause, settings, quit). The tray popover is a small custom window, not a native menu.

### Draft 4

Draft 3's direction (every stat its own picture, in a bento grid) is kept. Draft 4 makes the hub, the orb and the share cards one system with one visual language:

- Moonlets (luminous blue dots) are live agents, amber means it needs you. Moons are days. Books are words. Rings are limits, drawn as the orb's two tracks.
- One live data model drives every tile, so they move together: tokens a minute tick, the next novel fills on the shelf and drops in as a new book when done (the count bumps), today's moon fills, today's bar and the week total grow.
- Today, in tiles (window 1080 wide, 6 columns, 12px gaps, each picture on its tile's floor):
  - Right now (4 columns): live tokens a minute over a flowing line, a starfield, and the live orb itself in the same state as the desktop widget.
  - Live sessions: the same status lights as the orb; the session that needs you is first, with its request and a Review button; rows open the chat.
  - Written today: tokens as novels (about 120k tokens each) on a shelf, with the next one filling; hover any book.
  - Streak: the last 14 days as moon phases (fuller = busier, today glowing); hover a moon for date and hours. Gold moons in light mode.
  - Plan limits: per agent, a two-track ring (outer = 5-hour window, inner = week) around its logo, percent left and reset time. Coral under 20%.
  - This week (4 columns): week total vs the published average, today vs your own average, stacked bars by agent.
  - Plan value: 12.4×, your plan as a sliver next to the work it bought.
  - How you compare: Top 10% on the real distribution, source linked.
  - Moments: night orbiter, parallel pilot (new record), quick draw.
- Share studio (opens from Share your week): live card preview on the left; on the right, period (today, week, month), format, look, which stats to show, Copy image, Save image, Save video. Made locally, nothing uploaded.
  - Formats: Story 1080 × 1920 (Instagram, TikTok), Post 1080 × 1350, Wide 1200 × 630 (X, LinkedIn).
  - Looks: Midnight (deep space, blue aura, coral and indigo corner light, stars) and Daybreak (dawn gradient, white orb, gold moons). The hub's theme picks the default.
  - Card: the orb with a slowly orbiting halo moon, "31 hours" as the headline, up to four stats, the week's moons, the rank pill, wordmark.
  - Video: 6 seconds, moonlets orbit and numbers count up.
  - Plan value is off by default because it reveals what you pay.
- Activity heatmap cells are round (one moon a day). Activity, Agents and Settings otherwise stay as in draft 2.

### Draft 3 (superseded)

Bento with a separate agent time tile, plan value as vertical bars, a simple wide share card. Kept as the base for draft 4.

### Draft 2 (superseded)

- Navigation: Today, Activity, Agents, Settings.
- Today: greeting, with quiet status lines (streak, live agents) instead of boxes; the signature day dial (24-hour ring, inner track Claude Code, outer track Codex, arcs where agents worked, a moon at "now", agent time in the center; draws itself in, hover an arc for project and time); three key numbers set in large wide type with no boxes (tokens with a novels conversion, tasks shipped, plan value); one proud line with sources and the Share button; this week as one full-width chart.
- Activity (the trophy room): all-time totals, a nine-month heatmap, records, top projects, badges.
- Agents: two columns, no boxes; status, connection file, toggles; a trust note.
- Settings: one page; theme and orb size with previews, notifications, general.
- Share card: the week drawn as the same dial.
- Spacing scale 8/16/24/32/48; one left edge; numbers count up on open.
- Rejected: the dial's arcs did not read as elevated, and the novels stat and moments were missing.

## Hub design (draft 1, 2026-11-27, superseded)

Sidebar (Today, Agents, Notifications, Appearance, General) with the wordmark, connection status and "Star on GitHub".

- Today: greeting and the live orb; hero "Agent time today" with a comparison to your own average and a live tokens-per-minute chart; tiles for tokens (with a fun conversion, novels), tasks shipped, plan value (API-priced work vs your plan, e.g. 12.4×) and streak; "How you compare" against published benchmarks with sources; this week by agent; identity moments (night orbiter, parallel pilot, quick draw); a six-month activity heatmap; top projects.
- Benchmarks are real and cited: Claude Code users average about 20 hours a week (Anthropic research); about $13 of API-priced work per developer per active day, 90% under $30 (Claude Code docs, enterprise deployments). No data about other Moonlet users is collected.
- Share card: 1200 × 630, "my week in orbit", copied as an image locally; marketing through what people choose to post.
- Agents: connection cards with status, health, toggles, and a plain statement of what connecting changes.
- Appearance: theme and orb size with live previews on the real orb; notification settings.
- Chart rules (dataviz skill): agent colors validated for both themes (dark #D06C4C / #7A87F5, light #C8613E / #5B6CF0); bars at most 24px with 4px rounded data ends and 2px gaps; 2px lines with a 10% wash; legend for two series; text in text colors; charts drawn at real pixel size; hover tooltips everywhere.

## Stats (to explore with the hub)

Wispr Flow shows words per minute; Moonlet's equivalents, all from local data:

- Tokens per minute while agents work (live), and tokens today.
- Agent time today ("your agents worked 3h 12m for you").
- Tasks finished today and this week, with a daily streak.
- Top projects this week by agent time.
- Average time to answer an approval, peak number of agents at once, longest run.

Next step: build these in the hub, try which one or two earn a place in the widget itself (header line or hover label), and keep the rest in the hub.

## Later

- An X on cards to dismiss them without opening.
- The orb tilting slightly toward the cursor on hover.
- Numbers that roll like an odometer when they change.
- A "moon spawns" moment when an agent is first connected.
- Typed replies from a card.

## Architecture

```
Claude Code / Codex hooks
        |  (event JSON + secret key, localhost)
        v
moonlet-hook helper  --->  Moonlet core (Rust, Tauri)  --->  UI (React + Motion)
                             | session list, status rules
                             | usage readers
                             | window position, settings
```

1. Hook helper: Moonlet's own executable (`moonlet.exe hook <agent>`), which the agents run on each event. It forwards the event to the core and exits, giving up within 250 ms if Moonlet is not running. When approvals from the widget are on, it waits for the user's answer, then falls back to the agent's normal prompt on timeout.
2. Core (Rust): keeps sessions and statuses, applies the status rules, reads usage, pushes changes to the UI. No polling for status.
3. UI (TypeScript, React, Motion) in a transparent, frameless, always-on-top window that does not show in the taskbar.

### Hooks

- Claude Code: `~/.claude/settings.json` hooks; Codex: `~/.codex/hooks.json`. The exact events and fields, the tested versions and how to re-check them are in `COMPATIBILITY.md`.
- Connecting merges our entries into existing settings, keeps a backup, and never removes the user's own hooks. Disconnecting removes only ours.
- Codex runs a new hook only after the user trusts it (`/hooks` in Codex); Moonlet says so and never trusts hooks itself.

### Usage

- Codex: `rate_limits` (primary = 5-hour, secondary = weekly) from `token_count` events in `~/.codex/sessions/**/rollout-*.jsonl`.
- Claude Code: `rate_limits.five_hour` and `rate_limits.seven_day` from the status line input (Pro/Max only, updates while a session is active). Moonlet wraps the status line and passes any existing status line through unchanged. To verify: whether the desktop app's Code tab runs status line commands.
- Moonlet never reads login tokens or calls private usage endpoints.

### Notification text

- Approvals: the exact action from the hook ("wants to run `npm test`").
- Done: the first line of the agent's final message.

### Window

- Collapsed, the window is only as big as the orb, so it never blocks clicks on what is behind it.
- On expand, the window grows to full size first, then the content animates. On collapse, the content animates first, then the window shrinks.

### Open the chat

Shipped as "open project": clicking a session opens its folder in VS Code when installed, otherwise in Explorer. Later: per-app openers (Claude desktop app, Codex app, terminal windows) with a deep link to the exact chat where the app supports it.

## Security

- Watch-only by default: hooks print nothing, so agents keep their normal approval flow.
- Approve and deny from the widget is opt-in.
- The core accepts events only with a per-install secret key, bound to 127.0.0.1.

## Distribution

- GitHub repo with source. GitHub Actions builds the Windows installer and the macOS `.dmg` on each version tag (v0.1.0, v0.2.0, ...).
- Built-in updater pulls from GitHub Releases.
- Code signing decided later (unsigned builds show a first-run warning).

## Plan

v0.1 (for us, Windows first):

1. Look-and-feel prototype with fake data (demo mode)
2. Claude Code connection
3. Codex connection
4. Notification text
5. Open the chat
6. Approve and deny from the card (opt-in)
7. Usage rings
8. Hub window and tray icon (connect agents, appearance, notifications, shortcuts, general)

Later: typed replies from the card, more agents (Cursor and others), macOS polish, signing.

## Testing

- Status rules: unit tests in Rust, fed with recorded real hook payloads.
- UI: demo mode plays scripted sessions; also used to record the README GIF.

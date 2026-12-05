# Your recap: your year with your agents

Agreed in conversation, 5 December 2026.

## What it is

A Spotify Wrapped style story of your year with every agent Moonlet connects, inside the hub. On screen it's called
your **recap** ("Your 2026 recap"), which says what it is and keeps clear of Spotify's own name. It opens on Monday
14 December 2026 at 10:30 (each computer's own clock), counts from 1 January to the day you open it, stays at the top of Overview until 15 January, and
then lives in History as "Your 2026".

Moonlet's own history starts the day you install it, so a Wrapped made only from it would be nearly empty for
everyone at launch. Wrapped reads what the agents themselves keep on this computer instead, back to whatever is
still there, and says on each slide which dates it covers. On the machine it was designed on that went back to the
first Claude Code session ever (29 January), against 7 days of Moonlet history.

## The story

Twelve slides, each a 9:16 card (360 x 640 on screen, exported at 3x as a 1080 x 1920 story). What you see is what
you share: every slide is an HTML card, the same kind `ShareStudio` exports through `exportImage.ts`.

| # | Slide | Shows |
|---|---|---|
| 1 | Hello | When it started (your first session ever, if it was this year) and the days you worked |
| 2 | The flight | Your agents' hours, as trips to the Moon and back on the Apollo timetable (`flights.ts`) |
| 3 | Your crew | Each agent's share as an orbit, and the project it worked on most |
| 4 | Your top model | The model that did most of your work, and its share |
| 5 | Top 5 projects | Ranked by agent time |
| 6 | Your biggest day | The date, the hours, the projects, the most agents at once |
| 7 | Your hours | A 24-hour clock of when your agents work, and your peak hour |
| 8 | Words and worth | Words your agents wrote (in novels) and their value at API prices |
| 9 | Your type | A persona from how you work: what it means, why you're it (your numbers) and the types you're close to |
| 10 | Your words | Your go-to prompt (the short message you sent most), your other go-tos, then please, thanks, wtf, why |
| 11 | Your sky | Every day you worked is a star on a ring of the year, joined into your constellation |
| 12 | Your card | The summary anyone can read, with no Moonlet words, a small mark and the link |

A slide without enough data is skipped, never shown empty. With one agent, "Your crew" becomes "Just you and
Claude Code". The waiting and approval numbers Moonlet has only seen since install go on the sky's last line
("Moonlet joined on 27 November. Next year it has all of it.").

The card (12) uses only units everyone knows: days, hours, words, dollars. It comes as Story (1080 x 1920) and Post
(1080 x 1350), names agents in text, shows your go-to prompt, and has a switch that hides project names. A go-to that
names one of your projects is never shown. Its link is
`github.com/apattichis/moonlet` for now.

### Personas (slide 9)

Each rule scores how far past its threshold you are; the highest score of at least 1 wins, else The Builder.

| Type | Rule |
|---|---|
| The Night Owl | 30% or more of agent time between 10 pm and 4 am |
| The Early Bird | 25% or more between 5 am and 9 am |
| The Conductor | Two agents with 15% or more of the time each, or three agents at once |
| The Marathoner | Four hours or more of agent time on an average working day |
| The Weekend Warrior | 30% or more of working days on a weekend |
| The Explorer | 15 or more projects |
| The Loyalist | One project with half the year's time or more |
| The Steady Hand | Worked on half the days since your first this year, at least 30 of them |

## How it shows up

On 14 December at 10:30 (or the first time after it that Moonlet runs), at a calm moment (no agent working or waiting,
nothing full screen, not in quiet hours, you at the computer):

1. The orb shows a Moonlet card, "Your 2026 is ready", with the cheering moonlet and one chime.
2. A few seconds later the hub opens by itself, once, on a title card where nothing moves or plays until you click
   "Let's go". Esc closes it, it never opens itself again, and the card stays on Overview until 15 January.

Someone who installs Moonlet in that window goes from the welcome straight into their Wrapped.

## Music

A soundtrack synthesized in the browser, in the voice of `sound.ts`: a slow pad with a soft arpeggio that rises on
each reveal. No audio files and no licence. It follows the sound setting. Epidemic Sound (the user's subscription)
is used only for the announcement video on the user's own X; it doesn't cover shipping music inside an app.

## Data

A read-only scan in the core, `src-tauri/src/wrapped.rs`, returned to the hub as one `Year`. Everything counts from
1 January to the day you open it.

| Source | Used for |
|---|---|
| Claude Code transcripts (`~/.claude/projects`) | tokens, models, typed prompts, hours from the gaps between messages |
| Claude desktop agent sessions (`<config dir>/Claude/local-agent-mode-sessions`) | the same, from each session's transcript, or its `audit.jsonl` where it has none |
| Claude Code `history.jsonl` | prompts of chats whose transcript is gone (matched by `sessionId`) |
| Claude Code `stats-cache.json` | daily tokens on days Claude Code's own transcripts don't cover, and `firstSessionDate` |
| Codex `state_N.sqlite` and `thread_history_N.sqlite` | Codex's chats since it moved them out of its logs: turns with `duration_ms`, your messages, each chat's model and total tokens |
| Codex `~/.codex/sessions/YYYY/MM/DD` | tokens split by kind, for chats whose log is still here |
| Moonlet `stats/days.json` | Grok Build, measured hours, agents at once, approvals |

Counted once, however the agents store it:

- A resumed or forked Claude chat copies its history into a new file: message ids and prompt ids (`uuid`) are kept
  across files, and a copied prompt's turn adds no time.
- A forked Codex chat copies its parent's turns (same start, same length) and messages (same item ids): each once.
  Turns nested in another (`root_turn_id`) and helpers' threads (subagents, the guardian reviewer) add no time.
- A Codex chat in the database gives its time and prompts from there; its log, while it's still here, only its tokens.
- Codex keeps one total per chat once the log is gone: it's split by kind as the logs still here split theirs
  (about 97% cached input), else by a measured default, and its days are marked as estimated.
- Hours from Claude logs are the gaps between a chat's messages within a turn, each capped at ten minutes. Days with
  only prompts are estimated at your average turn length, and marked.
- For each day and agent, the larger of the log hours and Moonlet's measured hours is used. Agents at once, before
  Moonlet, is the most Codex chats with a turn running at the same moment.
- Projects are named for the project: the Git repository (a worktree resolves to its repository, also from its path
  once it's gone), else the folder inside the one that holds projects. App and sandbox folders, temporary folders and
  tools' own folders name nothing.
- Prompt text is read in memory and dropped: only counts and short go-to prompts (six words at most, no paths,
  numbers or code) are kept, in Moonlet's own folder.
- Results are cached in `stats/wrapped-scan.json`, per log by size and time and for the Codex database by its files'
  sizes and times. On the design machine the first scan read 5.7 GB in about 9 seconds (release build), later ones
  well under one. It never writes `days.json`, and opens the Codex databases read-only.
- WSL homes aren't scanned: reaching them can start the Linux VM.

## Testing

- Rust: small made-up logs and databases for Claude's counting across files, Codex's database (turns without a start,
  nested turns, helpers, scripts, a chat with both a log and rows), desktop sessions, go-tos, project names, paste
  stripping, prompts that two sources both have, and the cache.
- TypeScript: slide choice, personas and the constellation, on made-up years.
- The browser preview opens Wrapped with a made-up year (`?page=wrapped`), for screenshots and marketing captures.
  A date override (`moonlet.dev.today`, development builds only) tests 14 December.
- The desktop check runs on the isolated test copy (`MOONLET_TEST_DIR`), never on the real history.

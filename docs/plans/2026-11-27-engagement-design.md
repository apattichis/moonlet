# Engagement: medals, insights, celebrations and nudges

Date: 27 November 2026. Status: agreed direction, built in this order: hub structure, medals and Progress, insights, celebration and share, nudges and streak freezes, updates.

Moonlet already knows a lot about how you work with agents. This turns that into something you want to come back to: medals made from your own numbers, a few insights worth acting on, a moment when you earn something, and at most one quiet nudge a day. Everything is computed on your computer from the history Moonlet already keeps. Nothing is sent anywhere.

## Principles

- **Insight first.** Every medal and nudge says something true and useful about how you work. No points for opening the app.
- **Calm by default.** Agent alerts (needs you, done) are never gamified, never delayed and never mixed with nudges. Nudges respect quiet hours, full screen and Pause notifications, and one switch turns them off.
- **Made from your stats.** A medal's artwork is drawn from the numbers that earned it, so no two people's medals look the same.
- **One place for each thing.** Overview is now. History is what happened. Progress is what you're building toward.

## Hub structure

Sidebar: Overview, History, Progress, Agents, Settings (settings last, as in every desktop app).

- **Overview**, three parts: Right now (tokens a minute, the orb, live sessions); one quiet line of today (written, streak with freezes, plan limits); Insights (two or three, each with an action).
- **History**: This week (moved from Overview) above the calendar, totals, agents, projects and hours.
- **Progress**: your orbit rank and constellation, the medals (each shows your best, so records live there instead of a tile of their own), streak and freezes, plan value, how you compare.

## Medals

Twelve medals in four families. Ten are visible with three tiers (bronze, silver, gold); two are hidden until earned and have one tier. That makes 32 things to earn.

| Family | Medal | Measures | Bronze | Silver | Gold | Why it matters |
| --- | --- | --- | --- | --- | --- | --- |
| Orchestrate | Conductor | Most sessions working at once | 2 | 3 | 5 | Parallel sessions are how agent work scales. |
| Orchestrate | Full orbit | Agents that worked on the same day | 2 agents | 3 agents | 3 agents on 10 days | Each agent has strengths; using them together is a skill. |
| Orchestrate | Many worlds | Projects your agents worked in | 3 | 10 | 25 | Agents carry context you'd have to rebuild by hand. |
| Delegate | Autopilot | Longest single turn | 10 min | 30 min | 2 h | Long unattended runs come from clear instructions. |
| Delegate | Big day | Agent hours in one day | 2 h | 6 h | 12 h | Agent hours add up beyond your own. |
| Delegate | Shipped | Tasks finished, all time | 50 | 500 | 5,000 | A task is one piece of work you ask for, however many messages it takes (follow-ups like "yes do it" or "also handle errors" carry it on; a new request or a 15-minute pause starts another). It counts once, when the agent first changes files or runs commands for it, or has worked on it for two minutes. A question answered by reading doesn't count (from 1 December). |
| Delegate | Novelist | Tokens written, all time | 1 novel | 25 novels | 250 novels | A novel is 120,000 tokens. |
| Respond | Unblocked | Average answer to a request, last 30 days | under 60 s (5+) | under 20 s (20+) | under 8 s (50+) | Every second an agent waits, it isn't working. |
| Respond | Zero wait (hidden) | An answer in under 2 seconds | one tier | | | |
| Sustain | Unbroken | Longest streak, freezes included | 7 days | 30 days | 100 days | Habits beat bursts. |
| Sustain | Comeback (hidden) | Three days in a row after a week away | one tier | | | |
| Sustain | Paid in full | Plan value in a calendar month | 1x | 3x | 10x | Your subscription against the same work at API prices. |

Every tier records when it was earned (the first day the history crossed it), so medals are recomputed from history rather than stored, and the same everywhere.

**Orbit rank** ties them together: bronze is 1 point, silver 2, gold 3 (36 in all). Ranks: Ground control (0), Liftoff (3), Low orbit (7), High orbit (12), Lunar transfer (18), Far side (25), Deep space (32). Progress shows the rank, the points to the next one, and the medal closest to its next tier.

**Constellation.** Progress draws your medals as a constellation: one cluster per family, a star per medal, brighter by tier, with lines joining earned medals in a family. It fills in as you go, so the whole picture is the reward.

**Artwork.** Each medal is a metal disc (bronze, silver or gold finish, gradients and a sheen) with an engraved emblem drawn from its numbers: Conductor shows as many orbits as sessions you ran at once; Autopilot an arc as long as your longest turn; Unblocked a dial at your average answer time; Unbroken a ring of your streak's days; Paid in full a ring filled to your multiple; Full orbit the agents' colors. Locked medals show the emblem as an outline with a progress ring.

**Builder style**, from your numbers, for Progress and share cards: Orchestrator (often 3+ at once), Delegator (long turns), Quick draw (fast answers), Steady (long streaks), Sprinter (big days, short streaks). The strongest signal relative to its threshold wins.

## Insights

Two or three at a time on Overview, ranked by usefulness, each with an action. Conditions, in priority order:

1. A plan limit under 20%, with when it resets and which other agent has room.
2. A medal within 15% of its next tier ("2 tasks from Shipped, silver").
3. The streak at risk after 5pm with nothing done today, with freezes left.
4. Plan value pace ("At this pace your plan pays for itself on 14 December").
5. Today against your usual same weekday (tasks or hours, 1.5x or more).
6. Requests answered slowly while Approve from Moonlet is off for that agent.
7. A new record today (parallel sessions, longest turn, biggest day).

## The earning moment

When a tier is newly earned (compared with the tiers already seen, kept in local storage), the next time the hub is in front it plays the moment once: confetti for two and a half seconds (a canvas that stops and is removed, so it costs nothing after), the medal assembling (the disc scales in, the engraving draws, a sheen crosses the metal), the name and tier, the stat with its date, and two buttons: Share and Done. When the hub is closed, the orb shows a quiet card ("New medal: Conductor, silver") that opens it.

**Share cards** reuse the share studio: Story (9:16), Post (4:5) and X (1.91:1), dark or daybreak. A medal card shows the medal art, name and tier, the stat, your builder style and, when known, your Claude Code percentile. Chips choose what's on it. Nothing personal (projects, paths) is ever on a card unless you add it.

## Streak freezes

Earned automatically: one for every 7 days in a row, holding up to 2. A day with no work is covered by a freeze when you have one: the streak carries on (the day shows frozen) instead of resetting. Worked out from history on every read, so there is no state to lose or sync.

## Nudges

Moonlet's own cards appear by the orb, which stays on screen when the hub is closed, so that's the channel; never a system toast. They speak only at moments that make sense:

- **Never while the hub is in front**: it already shows insights and medal moments inline. Coming back to the hub itself clears what a card would have said.
- **Never while you're away** (no keyboard or mouse input for 5 minutes, read from the system): a card nobody sees is wasted. Moonlet notes the day's counts when you leave.
- **When you come back** after 15 minutes or more: what your agents finished meanwhile ("Claude Code and Codex finished 3 tasks"). After a night away, the first return between 5am and noon gets the morning brief instead: yesterday in a line, or last week's recap on a Monday.
- **When a stretch of agent work winds down** (nothing working for 20 minutes after 45 minutes or more of agent time): a wrap-up, or "Your biggest day yet".
- **A medal earned while the hub was closed.**
- **One nudge a day**, chosen by the bandit below, around the hour you usually start and only while no agent is working.

At most three a day, an hour apart (a medal or a return skips the spacing, not the cap). Never in quiet hours, full screen, while paused, or while a card is already showing; agent alerts are never held back for these. One switch in Settings turns them off.

Templates, each with its own condition: streak at risk (after 5pm, nothing today), a medal close, plan value milestone, plan limits reset, comeback (quiet 3+ days, names your last project), close to a record, freeze earned. The Monday recap is separate: last week's hours, tasks, novels and best day.

**Choosing which**, after Duolingo's published bandit (Yancey and Settles, KDD 2020, "A Sleeping, Recovering Bandit Algorithm for Optimizing Recurring Notifications"):

- Each template's score is its learned open rate minus the average, `s = (opens + 1) / (sends + 5) - mean`, less a recovering penalty for having been sent recently: `s - 0.017 * 0.5^(days since sent / 15)`.
- Only templates whose condition holds (the "sleeping" part) are candidates; one is picked by softmax over scores with temperature 0.0025, so better templates win more often but none is starved.
- The reward is opening Moonlet within 2 hours of a nudge (a click on the card or the hub coming to front). Learned and kept in local storage only.
- One adaptation: Duolingo's open rates come from millions of sends, one person's from about one a day. So each template's open rate is drawn from its Beta posterior (Thompson sampling) before scoring, which keeps every template in play while the evidence is thin and converges on the paper's rule as it grows. With the paper's temperature and plain means, the first lucky open would lock a template in.

When: once a day around the hour you usually start, worked out from your hours; streak-at-risk only after 5pm.

## Updates

Moonlet checks GitHub Releases for a signed update (Tauri's updater with a `latest.json` and a minisign key) once a day and on demand from Settings, downloads it in the background and asks before restarting. The signing key never leaves the release machine; the public key is in the app. A release workflow builds, signs and publishes on a version tag.

## Later: a token-saving mode (built 27 November as Lean answers)

Raised on 27 November, for after everything above runs smoothly. Popular "caveman" style skills make an agent answer tersely to spend far fewer output tokens. Moonlet is well placed to offer something like it, because it already connects to each agent and counts its tokens:

- **Lean mode per agent**, on the Agents page: Moonlet adds a terse-answers instruction the way it adds hooks (a Claude Code output style or skill, a Codex `AGENTS.md` note, a Cursor rule) and removes exactly that when you turn it off.
- **Proof, not promises**: tokens per finished task before and after, so the page can say "Lean mode cut output tokens 41% this week" and "your 5-hour window lasts about 1.6x longer". That feeds plan value and limits insights directly.
- **Fits the engagement loop**: a medal for tokens saved, and an insight when an agent is close to its limit ("turn on Lean mode for Codex").
- To check first: what the current caveman skill actually does and how much it saves, whether terse answers hurt task quality, and each agent's supported way to add such an instruction.

**What the research found** (27 November, from the project's README, [JuliusBrussee/caveman](https://github.com/JuliusBrussee/caveman)):

- Output savings are mostly what a one-line "Answer concisely" already gets. In its own ten-question test on Claude Opus 5.5: 6,983 output tokens with no instruction, 4,334 with "Answer concisely", 4,119 with `/caveman` (3% beyond concise) and 2,693 with `/ultracave`. JetBrains measured 8.5% fewer output tokens, not significant (p = 0.82).
- The bigger lever is input: "read less" cut whole-session input tokens 33.2% (885,793 to 591,673) with every answer still right, and compressing memory files like CLAUDE.md saved 22.8% to 49.1% per file.
- It keeps code, commands, paths and errors exact, never rewrites your prompts, and its rules cost about 1,160 input tokens. On per-request plans, shorter answers save nothing.
- It's now a broad toolkit with telemetry on by default and a cloud service, which doesn't fit Moonlet's promise that nothing leaves your computer. Moonlet shouldn't bundle it.

**So Moonlet's version should be:**

1. **Show where tokens go first.** Moonlet already has input, cached and output tokens per agent and session; a "Tokens" view can show the split and the biggest sessions, which is the honest starting point (usually input dominates).
2. **Lean answers**, one switch per agent: a short concise-answers instruction added the way hooks are (and removed exactly), with code, commands and errors exempt. Most of caveman's output saving, none of its weight.
3. **Measure, don't claim**: tokens per finished task for the two weeks before and after, per agent, shown only once there's enough data.
4. **Point at the input side**: flag a project's CLAUDE.md or AGENTS.md when it's large, and say what it costs per session.

**What was built** (27 November), on each agent's page under "Where your tokens go":

- The last seven days by kind: new input, read again from cache, saved to cache, and written, weighed by value at API prices (Cursor's own models have no price, so its split is by count). It usually says reading is most of it, and the takeaway line says so, with what cuts that part.
- The global CLAUDE.md or AGENTS.md (AGENTS.override.md when you have one, since Codex reads that instead): about how many tokens every session reads first, flagged Large past 2,000.
- Lean answers for Claude Code and Codex: one marked block at the end of that file (src-tauri/src/lean.rs), backed up first and removed byte for byte. Cursor keeps your rules in its settings, so there it's a rule to copy.
- Output tokens per finished task, the two weeks before against the two weeks after, leaving out the day it went on, shown once each side has 20 tasks.
- Not built: the medal and the limit insight. Output is about a fifth of an agent's use by value, so a "your window lasts longer" claim would oversell what concise answers save. The biggest sessions in the split are left for later too.

## Testing

- Unit tests for medal tiers and earn dates, freezes and streaks, the bandit's score and eligibility, and insight conditions, on hand-made histories.
- Visual checks of Overview, History, Progress, the celebration and each share format in the app, light and dark.
- CPU: confetti and the medal animation run only during the moment; nothing animates on Progress at rest.

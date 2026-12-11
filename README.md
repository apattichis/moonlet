<div align="center">

<img src="src-tauri/icons/128x128@2x.png" width="88" alt="">

# Moonlet

**A small orb in the corner of your screen that shows what your coding agents are doing.**<br>
They circle it as little moons, and it taps you the moment one needs you.

<p align="center">
  <a href="https://github.com/apattichis/moonlet/releases/latest/download/Moonlet-Windows-setup.exe"><img alt="Download for Windows" src="design/buttons/windows.png" height="44"></a>
  <a href="#set-it-up-with-your-agent"><img alt="Mac, coming soon" src="design/buttons/mac.png" height="44"></a>
</p>

<sub><img src="src/assets/brands/claude.svg" height="14" alt=""> Claude Code &nbsp;·&nbsp; <img src="src/assets/brands/codex.png" height="14" alt=""> Codex &nbsp;·&nbsp; <img src="src/assets/brands/grok-build.png" height="14" alt=""> Grok Build &nbsp;·&nbsp; more coming soon</sub><br>
<sub>Free and open source. On a Mac? Your agent can <a href="#set-it-up-with-your-agent">build it for you</a> until Apple signs it.</sub><br>
<sub>New: your 2026 recap, like Spotify Wrapped for your coding agents.</sub>

<br>

<a href="https://youtu.be/0tPvzZONwqo"><img src="design/campaign/film-cover.jpg" alt="Watch the Moonlet launch film on YouTube (1:26)"></a>

</div>

## Why I made it

When I write code myself, I feel the work. I struggle, it finally runs, and that's my payoff.

When agents write it, all of that happens out of sight. I wait, I keep checking terminals, and by the end of the day I've shipped more than ever but it feels like I didn't do much.

So I built Moonlet to bring that feeling back.

## What it does for me

The more agents I run, the worse it gets. Three tools, ten chats, all in different windows, and I keep switching to see who's stuck, and every switch breaks my focus. So I flipped it: I don't check on them, they call me.

Moonlet is a small orb in the corner of my screen. All my agents connect to it in a click, and every session becomes a little moon circling it, so one look tells me what's running, and I hear a soft chime when one finishes.

<img src="design/campaign/x-launch.png" alt="The Moonlet panel in the corner of a desktop: one request waiting for an answer, and sessions of Claude Code, Codex and Grok Build working and finished">

<table>
  <tr>
    <td width="50%"><img src="design/gifs/approve.gif" alt="A card slides out of the orb: billing-service wants to run npm run migrate. Approve is clicked and the card folds back into the orb"><br>When one needs me, its moon stops at the top and a card slides out, so I answer right there without leaving what I'm doing.</td>
    <td width="50%"><img src="design/gifs/keys.gif" alt="The panel: holding Alt and tapping a key hops between chats, Alt X turns a finished chat into moondust, and Alt U brings it back"><br>I hold Alt and tap ` to hop between my chats and let go to jump into one. Alt X clears the ones I'm done with, Alt U brings one back.</td>
  </tr>
</table>

And Alt Q opens the hub, where I see everything my agents did together: the hours, the tokens and what it would all cost.

## Then I made it kind of a game

Depending on how many hours my agents work, I travel to the Moon. I used the real hours each of the 6 Apollo missions took, so the first trip is 76 hours just to get there. And when you finish all six, you go to Mars.

<img src="design/gifs/moon.gif" alt="Your flight: a moonlet lifts off from Earth, flies to the Moon as the hours count up to 116, lands in the Sea of Tranquility, and Neil Armstrong's words appear">

The medals are the part I'm most proud of, because they're sneaky. One needs an agent to work 2 hours straight without me, and the only way to get it is a really clear prompt. Another needs 5 agents running at once, and another needs my average answer to be under 8 seconds. So chasing them is teaching me to use agents efficiently.

<img src="design/screens/medal.png" alt="Almost there: Autopilot, gold, is close. Longest turn 1h 46m of 2h. Long unattended runs come from clear instructions and good context.">

There's a day streak too, and the longer it runs, the more trails it unlocks for my orb. It's been working on me for days now lol.

<img src="design/gifs/trails.gif" alt="Trails: a 53-day streak, 47 days to Eclipse, and trails tried on the orb one by one: Comet, Moondust, Aurora and Nebula">

## Light, and it stays on your computer

It's written in Rust, so it's very light, and it uses no extra tokens. Everything stays on your computer. It's free and open source, I made it for fun.

## Set it up with your agent

Paste this into Claude Code or Codex and it installs Moonlet for you. On a Mac it's the way in until Apple signs the app: about ten minutes the first time.

```text
Install Moonlet for me from https://github.com/apattichis/moonlet

1. Clone it. Install what it needs to build, if it's missing:
   Rust (rustup), Node.js 20 or later and pnpm. On a Mac, the Xcode
   command line tools.
2. In the repository, run `pnpm install`, then build it:
   Mac:     pnpm tauri build --bundles app
   Windows: pnpm tauri build --bundles nsis
3. Install what it built, from src-tauri/target/release/bundle:
   Mac:     copy macos/Moonlet.app to /Applications
   Windows: run the installer in nsis/
4. Open Moonlet from where it's installed (on a Mac, from
   Applications), not from the build folder. Its welcome connects
   my agents in a click.
5. Tell me when the orb is in the corner of my screen. If I connected
   Codex, remind me to type /hooks in Codex and trust Moonlet's hooks.
```

## Then it made me a recap of my year

Every December it makes me a recap of my year with my agents, kind of like Spotify Wrapped but for coding: my hours as trips to the Moon, my biggest day, when I work, what I typed most, the kind of builder I am, and a card I can share. It reads the agents' own logs on my computer, so it covers the whole year, even the months before I installed Moonlet.

![Four cards from a year recap, like Spotify Wrapped for coding agents: the hours of agent work as trips to the Moon, the words they wrote, the prompt typed most, and a card to share](design/screens/recap.png)

## Privacy

Everything Moonlet knows stays on your computer. It has no account and sends nothing; it only downloads public model prices and its own updates. It can't approve anything unless you turn that on for an agent.

## Install

- **Windows:** [download the installer](https://github.com/apattichis/moonlet/releases/latest/download/Moonlet-Windows-setup.exe) and run it. It isn't signed yet, so Windows may say it protected your PC: choose **More info**, then **Run anyway**.
- **Mac:** coming soon, once Apple has signed it. Until then, [your agent can build it](#set-it-up-with-your-agent).

The first launch connects your agents and shows you around, and Moonlet keeps itself up to date.

## Shortcuts

| Keys | Does |
| --- | --- |
| Alt ` (the key above Tab) | Go to the chat that needs you most |
| Hold Alt, tap ` | Choose a chat; let go and you're there |
| Alt Q | Open the hub, where 1 to 5 are its pages; again to close it |
| Alt X, Alt U | Clear the chat you're on from the panel, and bring it back |
| Alt A, Alt D | Approve or deny the chat you're on, with the panel open (agents you allow) |
| Esc | Close, and back to where you were |

The first three work from any app, and you can change them in Settings. On a Mac, Alt is ⌥.

<details>
<summary><b>Connect agents by hand</b></summary>

<br>

From the Agents page, or from a terminal in the folder Moonlet is installed in (on a Mac it's `moonlet`, without `.exe`):

```
moonlet.exe connect claude
moonlet.exe connect codex
moonlet.exe connect cursor
moonlet.exe status
```

Connecting adds a few hook entries to the agent's own settings (`~/.claude/settings.json`, `~/.codex/hooks.json`, `~/.cursor/hooks.json`) and, for Claude Code, puts Moonlet in front of your status line so it can read exact cost and plan limits; your status line keeps working as before. The file is backed up first, and disconnecting (on the Agents page, or `moonlet.exe disconnect <agent>`) removes exactly what was added.

**Codex asks you to trust new hooks once.** After connecting, open Codex and type `/hooks`, then trust Moonlet's hooks. Codex skips new hooks until you do. Grok Build picks up new hooks by itself.

</details>

<details>
<summary><b>Build from source</b></summary>

<br>

You need [Rust](https://rustup.rs), [Node.js](https://nodejs.org) 20 or later and [pnpm](https://pnpm.io).

```
pnpm install
pnpm tauri dev
```

`pnpm tauri build` makes the release app and installers.

</details>

<details>
<summary><b>Compatibility and development</b></summary>

<br>

Tested with Claude Code 2.1.329, Codex 0.173.0 and Grok Build 3.32.10. [COMPATIBILITY.md](COMPATIBILITY.md) lists every hook, field and log Moonlet relies on, and how to check a new agent version.

- `src-tauri/` is the core, in Rust: hooks, sessions, the log readers, prices and history.
- `src/` is the interface, in React: the orb (`App.tsx`) and the hub (`src/hub/`).
- `pnpm dev` runs the interface in a browser with demo data, no agents needed.
- `cargo test` in `src-tauri/` runs the core's tests.

</details>

## Brand

The logo is [design/brand/mark.svg](design/brand/mark.svg); the app icons are made from [design/brand/app-icon.svg](design/brand/app-icon.svg) with `python design/brand/icons.py`. The images and GIFs here are captures of the real app with made-up work. The Claude Code, Codex and Grok Build logos belong to Anthropic, OpenAI and Anysphere; see [src/assets/brands/NOTICE.md](src/assets/brands/NOTICE.md).

## License

[MIT](LICENSE). The licence covers Moonlet's code and its own logo, not the Claude Code, Codex and Grok Build marks.

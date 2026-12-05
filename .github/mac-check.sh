#!/usr/bin/env bash
# Runs the built app on a Mac in a folder of its own, sends it what Claude Code sends, and checks what it did.
# Pictures and logs land in mac-out.
set -u
OUT="$PWD/mac-out"
mkdir -p "$OUT"
export MOONLET_TEST_DIR="$PWD/mac-test"
rm -rf "$MOONLET_TEST_DIR" && mkdir -p "$MOONLET_TEST_DIR"
APP="src-tauri/target/debug/bundle/macos/Moonlet.app/Contents/MacOS/moonlet"
[ -x "$APP" ] || APP="src-tauri/target/debug/bundle/macos/Moonlet.app/Contents/MacOS/Moonlet"
fail=0
check() { if eval "$2"; then echo "PASS  $1"; else echo "FAIL  $1"; fail=1; fi; }

"$APP" > "$OUT/app.log" 2>&1 &
PID=$!
for _ in $(seq 1 60); do [ -f "$MOONLET_TEST_DIR/ipc.json" ] && break; sleep 0.5; done
sleep 4
check "the app starts and stays up" "kill -0 $PID 2>/dev/null"
check "it listens for hooks" "[ -f \"$MOONLET_TEST_DIR/ipc.json\" ]"
screencapture -x "$OUT/1-start.png" || true

LOG="$MOONLET_TEST_DIR/chat.jsonl"
: > "$LOG"
hook() { printf '%s' "$2" | "$APP" hook "$1"; }
ev() { printf '{"hook_event_name":"%s","session_id":"aaaaaaaa-0000-4000-8000-000000000001","cwd":"/tmp/storefront","transcript_path":"%s"%s}' "$1" "$LOG" "${2:-}"; }
hook claude "$(ev SessionStart ',"source":"startup"')"
printf '{"type":"custom-title","customTitle":"Checkout on Safari"}\n' >> "$LOG"
hook claude "$(ev UserPromptSubmit ',"prompt":"Fix the checkout page please"')"
hook claude "$(ev PostToolUse ',"tool_name":"Edit","tool_input":{"file_path":"a.ts"}')"
sleep 4
screencapture -x "$OUT/2-working.png" || true
# A request a helper makes, as Claude Code sends it, answered by nobody: it has to let go by itself.
hook claude "$(ev PermissionRequest ',"tool_name":"Bash","tool_input":{"command":"npm test"},"agent_id":"a1","agent_type":"general-purpose"')" > "$OUT/permission.txt" 2>&1 &
sleep 4
screencapture -x "$OUT/3-needs-you.png" || true
hook claude "$(ev Stop ',"last_assistant_message":"Fixed the checkout page.","background_tasks":[]')"
sleep 3
screencapture -x "$OUT/4-done.png" || true
hook codex '{"hook_event_name":"UserPromptSubmit","session_id":"bbbbbbbb-0000-4000-8000-000000000002","cwd":"/tmp/mobile-app","prompt":"Prepare the build"}'
hook cursor '{"hook_event_name":"beforeSubmitPrompt","conversation_id":"cccccccc-0000-4000-8000-000000000003","generation_id":"g1","prompt":"Hello there","workspace_roots":["/tmp/landing"]}'
sleep 4
screencapture -x "$OUT/5-three-agents.png" || true
# A click on the orb opens the panel: clicks pass through the window everywhere but where the cursor check finds the
# orb. The real pointer goes there first (System Events' own click never moves it), then clicks twice: a Mac takes the
# first click on a window that isn't active to make it active.
cat > /tmp/click.swift <<'SWIFT'
import CoreGraphics
import Foundation
let p = CGPoint(x: Double(CommandLine.arguments[1])!, y: Double(CommandLine.arguments[2])!)
CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: p, mouseButton: .left)?.post(tap: .cghidEventTap)
usleep(600_000)
for _ in 0..<2 {
  for t in [CGEventType.leftMouseDown, .leftMouseUp] {
    CGEvent(mouseEventSource: nil, mouseType: t, mouseCursorPosition: p, mouseButton: .left)?.post(tap: .cghidEventTap)
    usleep(80_000)
  }
  usleep(900_000)
}
SWIFT
swift /tmp/click.swift 971 83 > "$OUT/orb-click.txt" 2>&1; sleep 2
screencapture -x "$OUT/5b-orb-clicked.png" || true

CHATS="$MOONLET_TEST_DIR/logs/chats.log"
cp "$CHATS" "$OUT/chats.log" 2>/dev/null
check "a Claude prompt shows as working" "grep -q 'aaaaaaaa claude working' \"$CHATS\""
check "a helper's request shows as needing you" "grep -q 'aaaaaaaa claude needs-you' \"$CHATS\""
check "its end shows as done" "grep -q 'aaaaaaaa claude done' \"$CHATS\""
check "a Codex prompt shows as working" "grep -q 'bbbbbbbb codex working' \"$CHATS\""
check "a Grok Build prompt shows as working" "grep -q 'cccccccc cursor working' \"$CHATS\""
check "a click on the orb opens the panel" "grep -q 'panel open' \"$CHATS\""
check "the app is still up" "kill -0 $PID 2>/dev/null"
sleep 22
check "the history is saved" "[ -s \"$MOONLET_TEST_DIR/stats/days.json\" ]"
ps -o %cpu=,rss= -p $PID | awk '{printf "the app: %s%% of a core, %d MB\n", $1, $2/1024}'
kill $PID 2>/dev/null
sleep 2
check "it quits" "! kill -0 $PID 2>/dev/null"

# Connected (this Mac is thrown away after), the hub opens on its pages. A click needs the runner's permission: without
# it, only the first page is pictured.
# A copy with a folder of its own never touches an agent's settings, so this one has none.
TEST="$MOONLET_TEST_DIR"; unset MOONLET_TEST_DIR
for a in claude codex cursor; do "$APP" connect $a >> "$OUT/connect.txt" 2>&1; done
"$APP" status >> "$OUT/connect.txt" 2>&1
check "Claude Code's settings have Moonlet's hooks" "grep -q 'hook claude' ~/.claude/settings.json"
check "Codex's too" "grep -q 'hook codex' ~/.codex/hooks.json"
check "Grok Build's too, with its helpers'" "grep -q 'hook cursor' ~/.cursor/hooks.json && grep -q subagentStop ~/.cursor/hooks.json"
"$APP" > "$OUT/app2.log" 2>&1 &
PID=$!
sleep 8
"$APP" > /dev/null 2>&1 &
sleep 5
hook claude "$(ev SessionStart ',"source":"startup"')"
hook claude "$(ev UserPromptSubmit ',"prompt":"Fix the checkout page please"')"
sleep 3
screencapture -x "$OUT/6-hub.png" || true
osascript -e 'tell application "System Events" to click at {70, 175}' > "$OUT/click.txt" 2>&1; sleep 4
screencapture -x "$OUT/7-hub.png" || true
osascript -e 'tell application "System Events" to click at {70, 245}' >> "$OUT/click.txt" 2>&1; sleep 4
screencapture -x "$OUT/8-hub.png" || true

# Both shortcuts, pressed for real: Option and the key above Tab for your chats, Control Option H for the hub.
SHORT="$HOME/Library/Application Support/app.moonlet/logs/chats.log"
says() { grep -c "$1" "$SHORT" 2>/dev/null || true; }
mkdir -p /tmp/storefront
hook codex '{"hook_event_name":"UserPromptSubmit","session_id":"bbbbbbbb-0000-4000-8000-000000000002","cwd":"/tmp/storefront","prompt":"Prepare the build"}'
sleep 2
osascript -e 'tell application "Finder" to activate'; sleep 2
BEFORE=$(says "panel open"); OPENED=$(says "opened: ")
osascript > "$OUT/keys.txt" 2>&1 <<'APPLE'
tell application "System Events"
  key down option
  key code 50
  delay 1
  do shell script "screencapture -x mac-out/9-held.png"
  key code 50
  delay 0.6
  key up option
end tell
APPLE
sleep 2
check "Option and the key above Tab is heard" "[ $(says 'shortcut: ') -ge 2 ]"
check "holding it shows the panel" "[ $(says 'panel open') -gt $BEFORE ]"
check "letting go opens one chat" "[ $(says 'opened: ') -eq $((OPENED + 1)) ]"
screencapture -x "$OUT/10-let-go.png" || true
osascript -e 'tell application "Finder" to activate'; sleep 2
BEFORE=$(says "panel open"); OPENED=$(says "opened: ")
osascript -e 'tell application "System Events" to key code 50 using option down' >> "$OUT/keys.txt" 2>&1; sleep 3
check "a quick tap goes straight to a chat, with no panel" "[ $(says 'opened: ') -eq $((OPENED + 1)) ] && [ $(says 'panel open') -eq $BEFORE ]"
osascript -e 'tell application "Finder" to activate'; sleep 2
osascript -e 'tell application "System Events" to key code 4 using {control down, option down}' >> "$OUT/keys.txt" 2>&1; sleep 4
check "Control Option H is heard" "[ $(says 'shortcut: the hub') -ge 1 ]"
screencapture -x "$OUT/11-hub-key.png" || true
osascript -e 'tell application "System Events" to get name of first process whose frontmost is true' >> "$OUT/keys.txt" 2>&1
cp "$SHORT" "$OUT/shortcuts.log" 2>/dev/null
grep -E "shortcut|panel|opened" "$SHORT" | tail -12

# A chat's own tab. Everything that asks Terminal something runs inside Terminal: a program may always talk to itself,
# so nothing here waits on a permission prompt that nobody is around to answer.
mkdir -p /tmp/tabs; EXE="$PWD/$APP"
get() { cat "/tmp/tabs/$1" 2>/dev/null; }
same() { [ -n "$(get "$1")" ] && [ "$(get "$1")" = "$(get "$2")" ]; }
waitfor() { for _ in $(seq 1 60); do [ -s "/tmp/tabs/$1" ] && return 0; sleep 0.5; done; return 1; }
front() { osascript -e 'tell application "System Events" to get name of first process whose frontmost is true' 2>> "$OUT/tabs.txt"; }
newtab() { osascript -e 'tell application "System Events" to keystroke "t" using command down' >> "$OUT/tabs.txt" 2>&1; }
cat > /tmp/tabs/shown.sh <<'SH'
#!/usr/bin/env bash
osascript -e 'tell application "Terminal"' -e 'with timeout of 8 seconds' -e 'get tty of selected tab of front window' -e 'end timeout' -e 'end tell'
SH
# Tab 1 waits for a second tab to open in front of it, then goes back to its chat as a click on it does.
cat > /tmp/tabs/first.command <<SH
#!/usr/bin/env bash
cd /tmp/storefront; tty > /tmp/tabs/first.tty
sleep 4; /tmp/tabs/shown.sh > /tmp/tabs/first.before 2>&1
"$EXE" host --focus > /tmp/tabs/first.txt 2>&1
/tmp/tabs/shown.sh > /tmp/tabs/first.after 2>&1; sleep 60
SH
chmod +x /tmp/tabs/shown.sh /tmp/tabs/first.command
TURNED=$(says "its tab: turned"); MISSED=$(says "its tab: not turned")
open -a Terminal; sleep 3
open -a Terminal /tmp/tabs/first.command
waitfor first.tty; sleep 1; newtab; sleep 1; open -a Finder
waitfor first.after; FRONT=$(front); screencapture -x "$OUT/12-tab.png" || true
get first.txt; echo "first tab $(get first.tty), before: $(get first.before), after: $(get first.after), in front: $FRONT"
check "a second tab was in front" "grep -q '^/dev/' /tmp/tabs/first.before && ! same first.before first.tty"
check "going back to a chat in Terminal turns to its tab" "same first.after first.tty"
check "and brings Terminal forward" "[ \"$FRONT\" = Terminal ]"
check "and its log says the tab was turned" "[ $(says 'its tab: turned') -gt $TURNED ] && [ $(says 'its tab: not turned') -eq $MISSED ]"
TURNED=$(says "its tab: turned"); MISSED=$(says "its tab: not turned")
# tmux, started in Terminal as you would: its second window, in a Terminal tab with another tab in front of it.
command -v tmux > /dev/null || brew install --quiet tmux > /dev/null 2>&1
TMUX_BIN=$(command -v tmux)
cat > /tmp/tabs/tmux.command <<SH
#!/usr/bin/env bash
export PATH="$(dirname "$TMUX_BIN"):\$PATH"
tty > /tmp/tabs/tmux.tty
tmux new-session -d -s work -n first
tmux new-window -d -t work -n chat "cd /tmp/storefront; sleep 4; /tmp/tabs/shown.sh > /tmp/tabs/tmux.before 2>&1; '$EXE' host --focus > /tmp/tabs/tmux.txt 2>&1; /tmp/tabs/shown.sh > /tmp/tabs/tmux.after 2>&1; sleep 60"
exec tmux attach -t work
SH
chmod +x /tmp/tabs/tmux.command
open -a Terminal /tmp/tabs/tmux.command
waitfor tmux.tty; sleep 1.5; newtab; sleep 1; open -a Finder
waitfor tmux.after; FRONT=$(front); screencapture -x "$OUT/13-tmux.png" || true
get tmux.txt; echo "tmux: $(tmux display-message -p -t work '#W'), tab $(get tmux.tty), before: $(get tmux.before), after: $(get tmux.after), in front: $FRONT"
check "going back to a chat in tmux turns to its window" "[ \"$(tmux display-message -p -t work '#W')\" = chat ]"
check "and to the Terminal tab that shows it" "grep -q '^/dev/' /tmp/tabs/tmux.before && ! same tmux.before tmux.tty && same tmux.after tmux.tty"
# Inside tmux the first try knows only its pane and the second finds the Terminal tab showing it: each says so.
check "and its log says so" "[ $(says 'its tab: turned') -gt $TURNED ] && [ $(says 'its tab: not turned') -eq $MISSED ]"
tmux kill-server 2>/dev/null
# What the shortcut does, as a command.
"$EXE" chats; sleep 2; screencapture -x "$OUT/14-chats-command.png" || true
check "'moonlet chats' is heard" "[ $(says 'panel open') -ge 1 ]"
check "the second start stays up too" "kill -0 $PID 2>/dev/null"
for a in claude codex cursor; do "$APP" disconnect $a >> "$OUT/connect.txt" 2>&1; done
check "disconnecting takes every hook back out" "! grep -qs 'moonlet' ~/.claude/settings.json ~/.codex/hooks.json ~/.cursor/hooks.json"
pkill -f "Moonlet.app" 2>/dev/null
cp -r "$TEST/logs" "$OUT/logs" 2>/dev/null
exit $fail

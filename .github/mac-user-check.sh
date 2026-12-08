#!/usr/bin/env bash
# A Mac user's Moonlet, for real. The app is started by macOS itself, as from the Applications folder, so it has only
# the permissions it asks for, and nobody here answers a prompt. Chats run in Terminal windows. Then everything a person
# does with the mouse or the keys: open a chat, drag and flick the orb, the shortcut tapped and held, the panel's own
# keys, a card's buttons, the hub. Each check says what a person would see.
# Usage: mac-user-check.sh <Moonlet.app> <folder for pictures and logs>. Only on a Mac that's thrown away after.
set -u
APP="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
OUT="$2"
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
EXE="$(ls "$APP"/Contents/MacOS/* | head -1)"
DATA="$HOME/Library/Application Support/app.moonlet"
LOG="$DATA/logs/chats.log"
fail=0
check() { if eval "$2"; then echo "PASS  $1"; else echo "FAIL  $1"; fail=1; fi; }
swiftc -O "$(dirname "$0")/mouse.swift" -o /tmp/mouse || { echo "FAIL  the mouse helper builds"; exit 1; }
M=/tmp/mouse
n=0
shot() { n=$((n + 1)); LAST="$OUT/$(printf %02d $n)-$1.png"; screencapture -x "$LAST" 2>/dev/null || true; }
says() { local c; c=$(grep -c -- "$1" "$LOG" 2>/dev/null); echo "${c:-0}"; }
front() { "$M" front; }
finder() { open -a Finder; sleep 1.5; }
keys() { osascript -e 'tell application "System Events"' -e "$1" -e 'end tell' >> "$OUT/keys.txt" 2>&1; }
# Waits up to $2 seconds for a check to hold, so a slow Mac never fails one and a fast one never waits long.
within() { for _ in $(seq 1 $(($2 * 4))); do eval "$1" && return 0; sleep 0.25; done; return 1; }
lingering() { pgrep -fl osascript >> "$OUT/osascript.txt" 2>&1 || true; }
num() { [[ "$1" =~ ^-?[0-9]+$ ]]; }
orb() { read -r OX OY <<< "$("$M" orb)"; }
away() { "$M" move 300 500; sleep 1.2; }
# The Codex app in front: Codex.app and ChatGPT.app can be one app (one bundle id, OpenAI's app under either name),
# and macOS starts whichever it picks; otherwise it's the app asked for by name ($1).
codex_front() {
  local f a b; f=$(front)
  [ "$f" = "$1" ] && return 0
  a=$(defaults read /Applications/Codex.app/Contents/Info CFBundleIdentifier 2>/dev/null)
  b=$(defaults read /Applications/ChatGPT.app/Contents/Info CFBundleIdentifier 2>/dev/null)
  [ -n "$a" ] && [ "$a" = "$b" ] && { [ "$f" = Codex ] || [ "$f" = ChatGPT ]; }
}

# Connected to Claude Code and Codex, as someone using them would be (this Mac is thrown away after).
"$EXE" connect claude > "$OUT/connect.txt" 2>&1
"$EXE" connect codex >> "$OUT/connect.txt" 2>&1
open -n "$APP"
within "[ -f \"$DATA/ipc.json\" ]" 30
sleep 5
shot start
check "the app starts when macOS opens it" "pgrep -f '$EXE' > /dev/null"

# Two chats, each in a Terminal window of its own, as Claude Code runs there: its hooks start inside that window.
mkdir -p /tmp/storefront /tmp/billing /tmp/u
chat() { # chat <id> <folder> <name>: a chat that started, worked and finished, then waits to be asked something
  cat > "/tmp/u/$3.command" <<SH
#!/usr/bin/env bash
cd /tmp/$2
ev() { printf '{"hook_event_name":"%s","session_id":"$1","cwd":"/tmp/$2","transcript_path":"/tmp/u/$3.jsonl"%s}' "\$1" "\${2:-}"; }
printf '%s' "\$(ev SessionStart ',"source":"startup"')" | "$EXE" hook claude
printf '%s' "\$(ev UserPromptSubmit ',"prompt":"Fix the $2 page please"')" | "$EXE" hook claude
printf '%s' "\$(ev PostToolUse ',"tool_name":"Edit","tool_input":{"file_path":"a.ts"}')" | "$EXE" hook claude
printf '%s' "\$(ev Stop ',"last_assistant_message":"Fixed the $2 page.","background_tasks":[]')" | "$EXE" hook claude
# A request that waits for an answer from Moonlet, as Claude Code's does, when the test asks for one.
while sleep 0.5; do
  if [ -f /tmp/u/$3.ask ]; then
    rm /tmp/u/$3.ask
    printf '%s' "\$(ev PermissionRequest ',"tool_name":"Bash","tool_input":{"command":"npm test"}')" | "$EXE" hook claude > /tmp/u/$3.answer
  fi
done
SH
  chmod +x "/tmp/u/$3.command"
  open -a Terminal "/tmp/u/$3.command"
}
chat aaaaaaaa-0000-4000-8000-00000000000a storefront store
within "[ \$(says 'aaaaaaaa claude done') -ge 1 ]" 30
sleep 2
chat bbbbbbbb-0000-4000-8000-00000000000b billing bill
within "[ \$(says 'bbbbbbbb claude done') -ge 1 ]" 30
sleep 2
within "[ \$(says 'claude place known: its window') -ge 2 ]" 10
grep "place known" "$LOG" | tail -4
check "Moonlet knows both chats run in Terminal" "[ \$(says 'claude place known: its window') -ge 2 ]"

# macOS's own question, "Moonlet wants access to control Terminal" (to turn to the chat's tab), answered as a person
# would: $1 is "Allow" or "Don't Allow". Prompts belong to UserNotificationCenter.
ASKED=0
answer() {
  within "[ \"\$(front)\" = UserNotificationCenter ]" 6 || return 1
  sleep 0.8
  shot asked
  PROMPT=$("$M" text "$LAST" | tr '\n' ' ')
  echo "      macOS asks: $(echo "$PROMPT" | grep -o '.Moonlet. wants access to control .[A-Za-z]*.')"
  "$M" find "$LAST" "$1" exact > /tmp/u/btn
  read -r PX PY < /tmp/u/btn
  echo "      '$1' at $PX,$PY"
  num "$PX" && "$M" click "$PX" "$PY"
  ASKED=$((ASKED + 1))
  sleep 2
}
# Opening a chat must bring its Terminal forward, never Finder with its folder. $3: how to answer macOS, if it asks.
went() { # went <check> <count of opened before> [answer]
  within "[ \$(says ' opened: ') -gt $2 ]" 8
  sleep 1
  [ -n "${3:-}" ] && answer "$3"
  sleep 1
  lingering
  local f; f=$(front)
  echo "      in front: $f; last: $(grep ' opened: ' "$LOG" | tail -1)"
  check "$1" "[ \"$f\" = Terminal ] && [ \$(says ' opened: ') -gt $2 ] && ! grep ' opened: ' \"$LOG\" | tail -1 | grep -q 'its folder'"
}
# A chat's row in the panel, read off the screen as a person reads it.
# Whether the orb's panel is open now, as Moonlet's own log says (each change of what the orb shows is a line).
panel_shown() { grep "orb cards" "$LOG" | tail -1 | grep -q "panel open"; }
row() { # a chat's row, read off the screen; further down a long list, scrolled to as a person would
  "$M" find "$LAST" "$1" > /tmp/u/row
  read -r RX RY < /tmp/u/row
  # An app starting for the first time can take the front as the panel opens, and the panel closes, as a menu does:
  # opened again, as a person would.
  if ! num "$RX" && ! panel_shown; then
    "$M" click "$OX" "$OY"; sleep 1.2
    shot reopened
    "$M" find "$LAST" "$1" > /tmp/u/row
    read -r RX RY < /tmp/u/row
  fi
  for _ in 1 2 3; do
    num "$RX" && break
    "$M" scroll $((OX + 150)) $((OY + 160)) -6; sleep 0.6
    shot scrolled
    "$M" find "$LAST" "$1" > /tmp/u/row
    read -r RX RY < /tmp/u/row
  done
  echo "      '$1' at $RX,$RY"
}

# --- The mouse. One click on the orb opens the panel, with another app in front: a Mac's first click on an app that
# isn't active only makes it active, unless the window takes it.
finder
away
orb
echo "      orb at $OX,$OY; window $("$M" bounds)"
check "the orb is found on screen" "num \"$OX\""
PANEL=$(says 'panel open')
"$M" click "$OX" "$OY"
within "[ \$(says 'panel open') -gt $PANEL ]" 3
sleep 0.6
shot one-click
check "one click on the orb opens the panel" "[ \$(says 'panel open') -gt $PANEL ]"
row storefront
OPENED=$(says ' opened: '); NOT=$(says 'its tab: not turned')
num "$RX" && "$M" click "$RX" "$RY"
# The first time, macOS asks about Terminal. Refused, the chat's Terminal still comes forward: that needs no permission.
went "one click on a chat brings its Terminal forward, even with macOS's question refused" "$OPENED" "Don't Allow"
check "macOS asked once, about Terminal" "[ $ASKED -eq 1 ] && echo \"\$PROMPT\" | grep -q 'wants access to control .Terminal'"
within "[ \$(says 'its tab: not turned') -gt $NOT ]" 5
check "refused, Moonlet says it couldn't turn to the tab, and goes on" "[ \$(says 'its tab: not turned') -gt $NOT ]"
shot clicked-chat

# The other chat the same way. Asked again (the answer reset, as for someone who changes their mind in System
# Settings), this time allowed: then it also turns to the chat's own tab.
tccutil reset AppleEvents app.moonlet >> "$OUT/keys.txt" 2>&1
finder
away
"$M" click "$OX" "$OY"; sleep 1.2
shot second-click
row billing
OPENED=$(says ' opened: '); TURNED=$(says 'its tab: turned')
num "$RX" && "$M" click "$RX" "$RY"
went "clicking the other chat brings its Terminal forward" "$OPENED" "Allow"
within "[ \$(says 'its tab: turned') -gt $TURNED ]" 5
check "allowed, it turns to the chat's own tab" "[ \$(says 'its tab: turned') -gt $TURNED ]"

# --- Dragging. The orb lands where it's let go and stays there when the pointer moves on.
finder
away
orb
TX=$((OX - 360)); TY=$((OY + 260))
# Mid-drag, the button still held: the orb is right under the pointer, not trailing behind it.
"$M" drag "$OX" "$OY" "$TX" "$TY" 500 hold
sleep 0.6
orb; HX=$OX; HY=$OY
"$M" up "$TX" "$TY"
echo "      held at $TX,$TY mid-drag: the orb at $HX,$HY"
check "mid-drag, the orb stays right under the pointer" "num \"$HX\" && [ \$(( (HX - TX) * (HX - TX) + (HY - TY) * (HY - TY) )) -le 9 ]"
sleep 1.5
away
orb; AX=$OX; AY=$OY
shot dropped
"$M" move $((TX + 260)) $((TY + 160)); sleep 1.5
orb; BX=$OX; BY=$OY
echo "      dragged to $TX,$TY: landed at $AX,$AY; after the pointer moved on, $BX,$BY"
check "a dragged orb lands where it's let go" "num \"$AX\" && [ \$(( (AX - TX) * (AX - TX) + (AY - TY) * (AY - TY) )) -le 9 ]"
check "and stays there when the pointer moves on" "num \"$AX\" && [ \"$AX $AY\" = \"$BX $BY\" ]"
# A quick flick: pressed, moved and let go within a few frames. Nothing may follow the pointer after.
"$M" drag "$AX" "$AY" $((AX + 90)) $((AY - 50)) 40
sleep 1.5
away
orb; CX=$OX; CY=$OY
"$M" move $((CX - 250)) $((CY + 200)); sleep 1.5
orb; DX=$OX; DY=$OY
echo "      flicked: at $CX,$CY; after the pointer moved on, $DX,$DY"
check "a quick flick never leaves the orb stuck to the pointer" "num \"$CX\" && [ \"$CX $CY\" = \"$DX $DY\" ]"
shot flicked
# Dropped near an edge, it snaps to it: 24 px from the edge, so its centre 52 px in.
"$M" drag "$DX" "$DY" 44 "$DY" 400
sleep 1.5
away
orb; EX=$OX; EY=$OY
echo "      dropped by the left edge: at $EX,$EY"
check "dropped by an edge, it snaps to it" "num \"$EX\" && [ $EX -ge 46 ] && [ $EX -le 58 ]"
PANEL=$(says 'panel open')
num "$EX" && "$M" click "$EX" "$EY"
within "[ \$(says 'panel open') -gt $PANEL ]" 3
check "and a click still opens the panel after all that" "[ \$(says 'panel open') -gt $PANEL ]"
shot after-drags
away

# --- The shortcut: Option and the key above Tab. A quick tap goes straight to a chat.
finder
OPENED=$(says ' opened: ')
keys 'key code 50 using option down'
went "a quick tap of the shortcut brings a chat's Terminal forward" "$OPENED"
# Held, it shows the panel; letting go opens the chat it's on.
finder
OPENED=$(says ' opened: '); PANEL=$(says 'panel open')
keys "key down option
key code 50
delay 1.2
do shell script \"screencapture -x '$OUT/held.png'\"
key up option"
check "holding the shortcut shows the panel" "[ \$(says 'panel open') -gt $PANEL ]"
went "letting go of it brings that chat's Terminal forward" "$OPENED"
# Tapped again while held, it moves to the next chat; letting go opens that one.
finder
OPENED=$(says ' opened: ')
keys 'key down option
key code 50
delay 1
key code 50
delay 0.8
key up option'
went "moving on with the shortcut and letting go brings that chat forward" "$OPENED"

# --- The panel's own keys, with Option still held: X clears the chat, U brings it back. They must reach Moonlet, and
# never type into the app in front.
finder
CLEARED=$(says ' cleared$'); BACK=$(says 'cleared no more')
keys "key down option
key code 50
delay 1.2
key code 7
delay 1
do shell script \"screencapture -x '$OUT/cleared.png'\"
key code 32
delay 1
key code 53
key up option"
sleep 1
check "Option X in the panel clears the chat" "[ \$(says ' cleared$') -gt $CLEARED ]"
check "Option U brings it back" "[ \$(says 'cleared no more') -gt $BACK ]"
# Escape shut the panel: the app that was in front comes back, and the orb stays on screen.
sleep 1
away
orb
check "Escape gives the keys back to the app that was in front" "[ \"\$(front)\" = Finder ]"
check "and the orb is still on screen" "num \"$OX\""
shot after-escape

# --- Answering from Moonlet is off on a new install: a card says where to answer instead. Turned on as a person does,
# in the hub: past the welcome page, Agents, Claude Code's Settings, then the switch. Each found as a screen reader
# finds it, and clicked with the real pointer.
tap() { # tap <name> [rightmost | a role]: one click on what's named so in Moonlet's windows, the leftmost by default
  # A window that has just opened takes a moment before a screen reader can read it: up to 6 seconds.
  for _ in $(seq 1 12); do "$M" named "$1" > /tmp/u/named; grep -q '^none' /tmp/u/named || break; sleep 0.5; done
  echo "      '$1': $(tr '\n' ';' < /tmp/u/named)"
  local order=head role=" "; [ "${2:-}" = rightmost ] && order=tail
  [[ "${2:-}" == AX* ]] && role=" $2 "
  read -r TX TY _ < <(grep -v '^none' /tmp/u/named | grep -- "$role" | sort -n -k1 | $order -1)
  num "${TX:-}" && "$M" click "$TX" "$TY"
  TX=""
}
# The hub's Agents page, as a person gets there. A hub just opened may celebrate medals earned since it was last open:
# that's closed with its Done, as a person closes it (Escape would close the hub). Then Agents, until its agent's own
# tabs show.
agents_page() {
  shot hub-fresh
  for _ in 1 2 3; do
    "$M" named Done | grep -q AXButton && tap Done AXButton && sleep 1
    tap Agents; sleep 1.5
    "$M" named Connection | grep -q AXRadioButton && return 0
  done
  return 1
}
finder
keys 'key code 4 using {control down, option down}'
within "[ \"\$(\"$M\" hub)\" = open ]" 8
sleep 1.5
tap "Skip for now"; sleep 1.5
check "the hub opens on its Agents page with a click" "agents_page"
tap Settings rightmost; sleep 1.5
shot agent-settings
tap "Approve from Moonlet" AXCheckBox; sleep 1
read -r _ _ _ SWITCH < <("$M" named "Approve from Moonlet" | grep ' AXCheckBox ')
echo "      the switch now: $SWITCH"
check "one click turns on 'Approve from Moonlet' in the hub" "[ \"$SWITCH\" = 1 ]"
keys 'key code 4 using {control down, option down}'
sleep 1.5

# --- A request that waits for you: its card's Approve, clicked once with another app in front.
finder
away
touch /tmp/u/store.ask
within "[ \$(says 'aaaaaaaa claude needs-you') -ge 1 ]" 15
sleep 2
shot card
row Approve
num "$RX" && "$M" click "$RX" "$RY"
within "grep -q '\"allow\"' /tmp/u/store.answer 2>/dev/null" 8
echo "      the request got: $(cat /tmp/u/store.answer 2>/dev/null)"
check "one click on a card's Approve answers the request" "grep -q '\"allow\"' /tmp/u/store.answer 2>/dev/null"
# And by keys: the shortcut held, then Option A.
finder
touch /tmp/u/bill.ask
within "[ \$(says 'bbbbbbbb claude needs-you') -ge 1 ]" 15
sleep 2
keys 'key down option
key code 50
delay 1.5
key code 0
delay 1
key up option'
within "grep -q '\"allow\"' /tmp/u/bill.answer 2>/dev/null" 8
echo "      the request got: $(cat /tmp/u/bill.answer 2>/dev/null)"
check "Option A in the panel answers the request" "grep -q '\"allow\"' /tmp/u/bill.answer 2>/dev/null"

# --- The hub's shortcut, Control Option H: it brings the hub forward (the welcome page opened on the first start), and
# pressed again closes it; then once more it opens a new one.
finder
keys 'key code 4 using {control down, option down}'
# Moonlet comes forward at once; the hub's window takes a moment to build (most of 2 seconds on these machines).
within "[ \"\$(\"$M\" hub)\" = open ] && [ \"\$(front)\" = Moonlet ]" 8
sleep 1
shot hub
check "Control Option H brings the hub forward" "[ \"\$(\"$M\" hub)\" = open ] && [ \"\$(front)\" = Moonlet ]"
keys 'key code 4 using {control down, option down}'
within "[ \"\$(\"$M\" hub)\" = none ] && [ \"\$(front)\" = Finder ]" 5
sleep 1
away
orb
check "pressed again, it closes the hub and the app before it comes back" "[ \"\$(\"$M\" hub)\" = none ] && [ \"\$(front)\" = Finder ]"
check "and the orb is still on screen" "num \"$OX\""
finder
keys 'key code 4 using {control down, option down}'
within "[ \"\$(\"$M\" hub)\" = open ] && [ \"\$(front)\" = Moonlet ]" 8
sleep 1
check "and once more, it opens it again, in front" "[ \"\$(\"$M\" hub)\" = open ] && [ \"\$(front)\" = Moonlet ]"
shot hub-again
keys 'key code 4 using {control down, option down}'
sleep 1.5

# --- Chats in the desktop apps. A chat in the Claude app is known by its own link (the app tells its hooks the chat's
# id); clicked, the Claude app comes forward on it. The real Claude app is installed here.
mkdir -p /tmp/claudeapp /tmp/codexapp /tmp/quiet /tmp/shown
desk() { printf '{"hook_event_name":"%s","session_id":"dddddddd-0000-4000-8000-00000000000d","cwd":"/tmp/claudeapp","transcript_path":"/tmp/u/desk.jsonl"%s}' "$1" "${2:-}" \
  | CLAUDE_CODE_ENTRYPOINT=claude-desktop CLAUDE_CODE_HOST_SESSION_ID=local_0a1b2c3d-0000-4000-8000-00000000abcd "$EXE" hook claude > /dev/null; }
desk SessionStart ',"source":"startup"'
desk UserPromptSubmit ',"prompt":"Tidy the claudeapp page"'
desk Stop ',"last_assistant_message":"Tidied.","background_tasks":[]'
echo "      claude:// opens in: $("$M" handler 'claude://claude.ai/epitaxy/local_0a1b2c3d-0000-4000-8000-00000000abcd')"
check "a chat in the Claude app is known by its own link" "[ \$(says 'dddddddd claude place known: its chat') -ge 1 ]"
finder; away
orb
"$M" click "$OX" "$OY"; sleep 1.2
shot desktop-panel
row claudeapp
OPENED=$(says ' opened: ')
num "$RX" && "$M" click "$RX" "$RY"
within "[ \$(says ' opened: ') -gt $OPENED ]" 8
within "[ \"\$(front)\" = Claude ]" 10
echo "      in front: $(front); last: $(grep ' opened: ' "$LOG" | tail -1)"
shot desktop-opened
check "clicking a Claude app chat brings the Claude app forward" "[ \"\$(front)\" = Claude ] && grep ' opened: ' \"$LOG\" | tail -1 | grep -q 'its chat'"

# A chat in the Codex app is known from its log's first line (Codex writes "Codex Desktop" there); clicked, the app that
# opens codex:// links comes forward on it.
CX=01a23c50-13e8-70c1-a0c8-b6a0ceec8865
ROLLOUT=/tmp/u/rollout-2026-12-07T12-00-00-$CX.jsonl
printf '{"type":"session_meta","payload":{"id":"%s","originator":"Codex Desktop","source":"vscode","cwd":"/tmp/codexapp"}}\n' "$CX" > "$ROLLOUT"
cx() { printf '{"hook_event_name":"%s","session_id":"%s","cwd":"/tmp/codexapp","transcript_path":"%s"%s}' "$1" "$CX" "$ROLLOUT" "${2:-}" | "$EXE" hook codex > /dev/null; }
cx SessionStart ',"source":"startup"'
cx UserPromptSubmit ',"prompt":"Ship the app"'
cx Stop ',"last_assistant_message":"Shipped."'
CODEX_APP=$("$M" handler "codex://threads/$CX")
echo "      codex:// opens in: $CODEX_APP"
check "a chat in the Codex app is known by its own link" "[ \$(says '01a23c50 codex place known: its chat') -ge 1 ]"
check "an app on this Mac opens codex:// links" "[ \"$CODEX_APP\" != none ]"
if [ "$CODEX_APP" != none ]; then
  WANT=$(basename "$CODEX_APP" .app)
  finder; away
  "$M" click "$OX" "$OY"; sleep 1.2
  shot codex-panel
  row codexapp
  OPENED=$(says ' opened: ')
  num "$RX" && "$M" click "$RX" "$RY"
  within "codex_front \"$WANT\"" 10
  echo "      in front: $(front); last: $(grep ' opened: ' "$LOG" | tail -1)"
  shot codex-opened
  check "clicking a Codex app chat brings $WANT forward" "codex_front \"$WANT\""
fi
# With ChatGPT installed too, macOS may give codex:// links to it. A chat Moonlet knows runs in the Codex app opens in
# it by name (open -a), and the Codex app takes the link.
# The Codex app's install may be ChatGPT under another name (one bundle id): then ChatGPT is the Codex app.
CODEX_ID=$(defaults read /Applications/Codex.app/Contents/Info CFBundleIdentifier 2>/dev/null)
CHATGPT_ID=$(defaults read /Applications/ChatGPT.app/Contents/Info CFBundleIdentifier 2>/dev/null)
CODEX_NAME=Codex
[ -n "$CODEX_ID" ] && [ "$CODEX_ID" = "$CHATGPT_ID" ] && CODEX_NAME=ChatGPT
echo "      bundle ids: Codex.app '$CODEX_ID', ChatGPT.app '$CHATGPT_ID': the Codex app shows as $CODEX_NAME"
if [ -d /Applications/Codex.app ]; then
  finder
  open -a /Applications/Codex.app "codex://threads/$CX"
  within "codex_front $CODEX_NAME" 10
  shot codex-by-name
  check "asked by name, the Codex app ($CODEX_NAME) takes its own chat's link" "codex_front $CODEX_NAME"
fi

# --- A Codex app chat its hooks never tell Moonlet about (the app was open before they were added, or they aren't
# trusted yet): followed from Codex's own log, as the app writes it. Nothing here runs a hook for it.
FX=0b0b0b0b-1111-4222-8333-444444444444
FDIR="$HOME/.codex/sessions/$(date +%Y/%m/%d)"
mkdir -p "$FDIR" /tmp/followed
FLOG="$FDIR/rollout-$(date +%Y-%m-%dT%H-%M-%S)-$FX.jsonl"
cl() { printf '{"timestamp":"%s","type":"%s","payload":%s}\n' "$(date -u +%Y-%m-%dT%H:%M:%S.000Z)" "$1" "$2" >> "$FLOG"; }
cl session_meta "{\"id\":\"$FX\",\"originator\":\"Codex Desktop\",\"cwd\":\"/tmp/followed\"}"
cl event_msg '{"type":"task_started"}'
cl event_msg '{"type":"user_message","message":"Add the receipts page"}'
within "[ \$(says '0b0b0b0b codex working') -ge 1 ]" 15
check "a Codex app chat its hooks don't tell is seen working, from its log" "[ \$(says '0b0b0b0b codex working') -ge 1 ]"
cl response_item '{"type":"function_call","name":"apply_patch"}'
cl event_msg '{"type":"task_complete","last_agent_message":"Added the receipts page."}'
within "[ \$(says '0b0b0b0b codex done') -ge 1 ] && [ \$(says 'cards [^;]*0b0b0b0b') -ge 1 ]" 10
check "and seen finishing, with its card" "[ \$(says '0b0b0b0b codex done') -ge 1 ] && [ \$(says 'cards [^;]*0b0b0b0b') -ge 1 ]"
if [ -d /Applications/Codex.app ]; then
  # Clicked, it opens in the Codex app (open since the step before), even with ChatGPT taking codex:// links.
  finder; away
  "$M" click "$OX" "$OY"; sleep 1.2
  shot followed-panel
  row followed
  num "$RX" && "$M" click "$RX" "$RY"
  within "codex_front $CODEX_NAME" 10
  echo "      in front: $(front); last: $(grep ' opened: ' "$LOG" | tail -1)"
  check "clicking it opens the Codex app ($CODEX_NAME)" "codex_front $CODEX_NAME"
fi

# --- A chat in Cursor (its hooks, which Grok Build shares) whose window Moonlet didn't catch: clicked, it opens in
# Cursor, never in Finder. The real Cursor app is installed here: Grok Build since 30 November 2026, its new name.
mkdir -p /tmp/cursorapp
cu() { printf '{"hook_event_name":"%s","conversation_id":"c0c0c0c0-0000-4000-8000-0000000000c0","generation_id":"g1","workspace_roots":["/tmp/cursorapp"]%s}' "$1" "${2:-}" | "$EXE" hook cursor > /dev/null; }
cu sessionStart
cu beforeSubmitPrompt ',"prompt":"Polish the cursorapp page"'
sleep 2
check "a chat in Cursor shows up" "[ \$(says 'c0c0c0c0 cursor working') -ge 1 ]"
CURSOR_NAME=""
for c in "Grok Build" Cursor; do [ -d "/Applications/$c.app" ] && { CURSOR_NAME=$c; break; }; done
check "Cursor (or Grok Build, its new name) is installed here" "[ -n \"$CURSOR_NAME\" ]"
if [ -n "$CURSOR_NAME" ]; then
  finder; away
  "$M" click "$OX" "$OY"; sleep 1.2
  shot cursor-panel
  row cursorapp
  OPENED=$(says ' opened: ')
  num "$RX" && "$M" click "$RX" "$RY"
  within "[ \"\$(front)\" = \"$CURSOR_NAME\" ]" 20
  echo "      in front: $(front); last: $(grep ' opened: ' "$LOG" | tail -1)"
  shot cursor-opened
  check "clicking a Cursor chat brings $CURSOR_NAME forward, never Finder" "[ \"\$(front)\" = \"$CURSOR_NAME\" ]"
fi

# --- Codex already open when its hooks changed (its app runs for days): the Agents page says to quit it with ⌘Q,
# since closing its window keeps it running. A program named codex, started before the change.
cp /bin/sleep /tmp/u/codex
/tmp/u/codex 900 &
OLD_CODEX=$!
sleep 2
touch ~/.codex/hooks.json
finder
keys 'key code 4 using {control down, option down}'
within "[ \"\$(\"$M\" hub)\" = open ]" 8
sleep 1.5
check "the hub opens on its Agents page with a click" "agents_page"
# Codex's tab in the list, named by all its text ("Codex" and how it's doing).
"$M" named Codex starting | grep ' AXRadioButton ' | head -1 > /tmp/u/named
echo "      Codex's tab: $(cat /tmp/u/named)"
read -r TX TY _ < /tmp/u/named
num "${TX:-}" && "$M" click "$TX" "$TY"
sleep 2.5
shot codex-restart
"$M" text "$LAST" | tr '\n' ' ' > /tmp/u/page
echo "      the page says: $(grep -o 'was already open[^.]*\.[^.]*\.' /tmp/u/page | head -1)"
check "Codex open from before its hooks changed: the page says to quit it with ⌘Q" "grep -q 'already open when its hooks changed' /tmp/u/page && grep -q 'Quit the Codex app' /tmp/u/page"
kill $OLD_CODEX 2>/dev/null
keys 'key code 4 using {control down, option down}'
sleep 1.5

# --- Requests nobody has to answer never pop a card: Codex's own reviewer deciding (its automatic review, the default
# for many), an agent going on by itself in a moment, one that never asks (full access). One left waiting for you does.
SP=5a5a5a5a-1111-4222-8333-444444444444
mkdir -p /tmp/spam
spx() { printf '{"hook_event_name":"%s","session_id":"%s","cwd":"/tmp/spam","transcript_path":"/tmp/u/spam.jsonl"%s}' "$1" "$SP" "${2:-}" | "$EXE" hook codex > /dev/null; }
asked() { printf ',"tool_name":"Bash","tool_input":{"command":"%s"},"permission_mode":"%s"' "$1" "${2:-default}"; }
spx SessionStart ',"source":"startup"'
spx UserPromptSubmit ',"prompt":"Tidy the spam page"'
sleep 1
# Codex's reviewer decides this chat's requests ("Approve for me"), as its log says, each line with its time. Codex keeps
# one reviewer for a while and hands it each request in turn, beginning some seconds after the chat asked; once allowed,
# the command runs as long as it takes. As a chat in the Codex app did on 8 December.
now() { date -u +%Y-%m-%dT%H:%M:%S.000Z; }
reviewer_is() { printf '{"timestamp":"%s","type":"turn_context","payload":{"approval_policy":"on-request","approvals_reviewer":"%s"}}\n' "$(now)" "$1" >> /tmp/u/spam.jsonl; }
printf '{"timestamp":"%s","type":"session_meta","payload":{"id":"%s","thread_source":"user"}}\n' "$(now)" "$SP" > /tmp/u/spam.jsonl
reviewer_is auto_review
RDIR="$HOME/.codex/sessions/$(date +%Y/%m/%d)"
mkdir -p "$RDIR"
RLOG="$RDIR/rollout-$(date +%Y-%m-%dT%H-%M-%S)-6b6b6b6b-1111-4222-8333-444444444444.jsonl"
review() { printf '{"timestamp":"%s","type":"event_msg","payload":{"type":"%s"}}\n' "$(now)" "$1" >> "$RLOG"; }
printf '{"timestamp":"%s","type":"session_meta","payload":{"id":"6b6b6b6b-1111-4222-8333-444444444444","parent_thread_id":"%s","thread_source":"guardian_review"}}\n' "$(now)" "$SP" > "$RLOG"
review task_started; review task_complete
sleep 3
SENT=$(date +%s)
spx PermissionRequest "$(asked 'rm -rf build')"
TOOK=$(( $(date +%s) - SENT ))
sleep 7
review task_started
sleep 3
review task_complete
sleep 10
spx PostToolUse ',"tool_name":"Bash","tool_input":{"command":"rm -rf build"}'
sleep 2
echo "      the hook took ${TOOK}s; $(grep '5a5a5a5a codex' "$LOG" | grep -o 'reviewer [a-z ]*' | tr '\n' ';')"
check "a request Codex's own reviewer decides never shows a card, nor waits on Moonlet" "[ \$(says '5a5a5a5a codex needs-you') -eq 0 ] && [ \$(says 'cards [^;]*5a5a5a5a') -eq 0 ] && [ \$(says '5a5a5a5a codex reviewer took it') -ge 1 ] && [ $TOOK -le 2 ]"
# Back to deciding yourself: from here on its requests are yours.
reviewer_is user
# It goes on by itself within a second.
spx PermissionRequest "$(asked 'npm test')"
sleep 1
spx PostToolUse ',"tool_name":"Bash","tool_input":{"command":"npm test"}'
sleep 3
check "a request that goes on by itself in a moment never shows a card" "[ \$(says '5a5a5a5a codex needs-you') -eq 0 ]"
# Full access: Codex runs everything without asking anyone.
spx PermissionRequest "$(asked make bypassPermissions)"
sleep 4
check "an agent that never asks (full access) never shows a card" "[ \$(says '5a5a5a5a codex needs-you') -eq 0 ]"
# And one left waiting for you: its card comes out.
spx PermissionRequest "$(asked 'deploy to production')"
within "[ \$(says '5a5a5a5a codex needs-you') -ge 1 ] && [ \$(says 'cards [^;]*5a5a5a5a:approval') -ge 1 ]" 12
check "a request left waiting for you still shows its card" "[ \$(says '5a5a5a5a codex needs-you') -ge 1 ] && [ \$(says 'cards [^;]*5a5a5a5a:approval') -ge 1 ]"
spx PostToolUse ',"tool_name":"Bash","tool_input":{"command":"deploy to production"}'
sleep 1
# With the reviewer deciding again, one its rules keep from it (a site, say) still comes to you: no review taken up
# in a minute, and its card comes out.
reviewer_is auto_review
NEEDS=$(says '5a5a5a5a codex needs-you')
spx PermissionRequest "$(asked 'open the payments site')"
within "[ \$(says '5a5a5a5a codex needs-you') -gt $NEEDS ]" 75
check "a request no reviewer takes up still comes to you" "[ \$(says '5a5a5a5a codex reviewer never took it') -ge 1 ] && [ \$(says '5a5a5a5a codex needs-you') -gt $NEEDS ]"
spx Stop ',"last_assistant_message":"Done."'
sleep 1

# --- Full screen: cards wait while the app in front is full screen. Terminal goes full screen, a chat finishes, and no
# card comes out; back from full screen, the next one does.
open -a Terminal; sleep 2
keys 'key code 3 using {control down, command down}'
within "[ \"\$(\"$M\" fullscreen | cut -d' ' -f1)\" = yes ]" 8
echo "      full screen, by its window: $("$M" fullscreen)"
check "Terminal is full screen" "[ \"\$(\"$M\" fullscreen | cut -d' ' -f1)\" = yes ]"
shot full-screen
quiet() { printf '{"hook_event_name":"%s","session_id":"%s","cwd":"/tmp/%s","transcript_path":"/tmp/u/%s.jsonl"%s}' "$1" "$2" "$3" "$3" "${4:-}" | "$EXE" hook claude > /dev/null; }
for e in "SessionStart|,\"source\":\"startup\"" "UserPromptSubmit|,\"prompt\":\"Tidy the quiet page\"" "PostToolUse|,\"tool_name\":\"Edit\",\"tool_input\":{\"file_path\":\"a.ts\"}" "Stop|,\"last_assistant_message\":\"Tidied.\",\"background_tasks\":[]"; do
  quiet "${e%%|*}" eeeeeeee-0000-4000-8000-00000000000e quiet "${e#*|}"
done
sleep 4
check "with an app full screen, a finished chat shows no card" "[ \$(says 'cards [^;]*eeeeeeee') -eq 0 ]"
keys 'key code 3 using {control down, command down}'
within "[ \"\$(\"$M\" fullscreen | cut -d' ' -f1)\" = no ]" 8
sleep 1
for e in "SessionStart|,\"source\":\"startup\"" "UserPromptSubmit|,\"prompt\":\"Tidy the shown page\"" "PostToolUse|,\"tool_name\":\"Edit\",\"tool_input\":{\"file_path\":\"a.ts\"}" "Stop|,\"last_assistant_message\":\"Tidied.\",\"background_tasks\":[]"; do
  quiet "${e%%|*}" ffffffff-0000-4000-8000-00000000000f shown "${e#*|}"
done
within "[ \$(says 'cards [^;]*ffffffff') -ge 1 ]" 6
check "and with nothing full screen, the next one does" "[ \$(says 'cards [^;]*ffffffff') -ge 1 ]"

check "the app is still up" "pgrep -f '$EXE' > /dev/null"
lingering
echo "--- osascript still running after a click (a permission prompt nobody answered):"
sort -u "$OUT/osascript.txt" 2>/dev/null
cp -r "$DATA/logs" "$OUT/logs" 2>/dev/null
pkill -f "$EXE" 2>/dev/null
exit $fail

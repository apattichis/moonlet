#!/usr/bin/env bash
# Moonlet on a Linux desktop nobody sees: it starts, shows itself, lets clicks through, hears real hooks and keys, and goes
# to a chat's own tab. Pictures and logs land in linux-out.
OUT="$PWD/linux-out"; mkdir -p "$OUT"; FAILED=0
check() { if eval "$2"; then echo "PASS  $1"; else echo "FAIL  $1"; FAILED=$((FAILED + 1)); fi; }
shot() { import -window root "$OUT/$1.png" 2>/dev/null || true; }
export XDG_SESSION_TYPE=x11; unset WAYLAND_DISPLAY
xsetroot -solid "#4a6a8a"
xfwm4 --compositor=on > "$OUT/xfwm4.log" 2>&1 &
sleep 2
stalonetray --geometry 3x1+10+10 > /dev/null 2>&1 &
EXE=$PWD/src-tauri/target/debug/moonlet
DATA="$HOME/.local/share/app.moonlet"
rm -rf "$DATA"
"$EXE" > "$OUT/app.log" 2>&1 & PID=$!
for _ in $(seq 60); do [ -f "$DATA/ipc.json" ] && break; sleep 0.5; done
sleep 6; shot 1-orb
check "it starts and stays up" "kill -0 $PID 2>/dev/null"
check "its hooks can reach it" "[ -f '$DATA/ipc.json' ]"
ORB=$(for w in $(xdotool search --pid $PID --onlyvisible --name '^Moonlet$'); do xwininfo -id "$w" | grep -q 'Width: 400' && echo "$w"; done | head -1)
check "the orb is on the screen" "[ -n '$ORB' ]"
xwininfo -id "$ORB" > "$OUT/orb-window.txt" 2>&1; xwininfo -id "$ORB" -shape >> "$OUT/orb-window.txt" 2>&1
read -r OX OY <<< "$(xdotool getwindowgeometry --shell "$ORB" 2>/dev/null | awk -F= '/^X=/{x=$2} /^Y=/{y=$2} END{print x, y}')"
echo "the orb's window is at $OX $OY"
LOG="$DATA/logs/chats.log"
says() { grep -c "$1" "$LOG" 2>/dev/null || true; }
under() { eval "$(xdotool mousemove "$1" "$2" getmouselocation --shell)"; echo "$WINDOW"; }

# Two kitty tabs, a chat in each: the hooks run from inside, as an agent runs them (no terminal of their own).
mkdir -p /tmp/storefront /tmp/kit; SOCK=unix:/tmp/kit/kitty
cat > /tmp/kit/agent.sh <<'SH'
#!/usr/bin/env bash
cd /tmp/storefront
for n in SessionStart UserPromptSubmit Stop; do
  printf '{"hook_event_name":"%s","session_id":"%s","cwd":"/tmp/storefront","prompt":"Fix the page please","source":"startup","last_assistant_message":"Done"}' "$n" "$1" | setsid "$2" hook claude
done
touch "/tmp/kit/$1"; sleep 600
SH
# And a tab that asks to be gone back to, three seconds later, as a click does.
cat > /tmp/kit/back.sh <<'SH'
#!/usr/bin/env bash
cd /tmp/storefront; "$2" host --focus > "/tmp/kit/$1.txt" 2>&1; sleep 600
SH
chmod +x /tmp/kit/*.sh
A=aaaaaaaa-0000-4000-8000-000000000001; B=bbbbbbbb-0000-4000-8000-000000000002
export LIBGL_ALWAYS_SOFTWARE=1
kitty -o allow_remote_control=yes --listen-on "$SOCK" /tmp/kit/agent.sh $A "$EXE" > "$OUT/kitty.log" 2>&1 &
for _ in $(seq 40); do [ -f /tmp/kit/$A ] && break; sleep 0.5; done
kitty @ --to "$SOCK" launch --type=tab --tab-title second /tmp/kit/agent.sh $B "$EXE" > /dev/null 2>> "$OUT/kitty.log"
for _ in $(seq 40); do [ -f /tmp/kit/$B ] && break; sleep 0.5; done
sleep 2; shot 2-kitty
check "a chat in kitty is found" "grep -q 'aaaaaaaa claude place known: its window' '$LOG'"
check "and the one in its second tab" "grep -q 'bbbbbbbb claude place known: its window' '$LOG'"
kitty @ --to "$SOCK" launch --type=tab --tab-title back /tmp/kit/back.sh kitty "$EXE" > /dev/null 2>> "$OUT/kitty.log"
sleep 1; kitty @ --to "$SOCK" focus-tab --match title:second 2>> "$OUT/kitty.log"
xterm -geometry 60x10+900+700 -e sleep 600 & sleep 1.2; xdotool search --class xterm windowactivate 2>/dev/null
focused() { kitty @ --to "$SOCK" ls | python3 -c 'import json,sys; print([t["title"] for o in json.load(sys.stdin) for t in o["tabs"] if t["is_focused"]][0])'; }
sleep 4; shot 3-kitty-back; cat /tmp/kit/kitty.txt
check "going back to a chat in kitty turns to its tab" "[ \"\$(focused)\" = back ]"
check "and brings kitty forward, with nothing else installed" "xprop -id \$(xdotool getactivewindow) WM_CLASS | grep -qi kitty"
# xterm, which has one window per chat.
xterm -T one -geometry 60x10+100+700 -e /tmp/kit/back.sh xterm "$EXE" & sleep 1.5
xdotool search --class kitty windowactivate 2>/dev/null; sleep 3.5; cat /tmp/kit/xterm.txt
check "going back to a chat in xterm brings its window forward, of two" "[ \"\$(xdotool getactivewindow getwindowname)\" = one ]"
# tmux in an xterm: its second window.
tmux new-session -d -s work -n first; tmux new-window -t work -n chat "/tmp/kit/back.sh tmux '$EXE'"
xterm -T tmuxed -geometry 80x20+500+100 -e tmux attach -t work & sleep 0.8; tmux select-window -t work:first
xdotool search --class kitty windowactivate 2>/dev/null; sleep 4.5; cat /tmp/kit/tmux.txt
check "going back to a chat in tmux turns to its window" "[ \"\$(tmux display-message -p -t work '#W')\" = chat ]"
shot 4-tmux

# Clicks: through the window everywhere but on the orb itself.
check "the empty part of its window lets clicks through" "[ \"\$(under $((OX + 60)) $((OY + 400)))\" != '$ORB' ]"
SPOT=$(python3 - "$OUT/orb-window.txt" "$OX" "$OY" <<'PY'
import sys
print(int(sys.argv[2]) + 400 - 24 - 28, int(sys.argv[3]) + 24 + 28)
PY
)
# The pointer over the orb opens its panel.
xdotool mousemove $SPOT; sleep 0.3; xdotool mousemove_relative 1 1; sleep 2; shot 5-over-orb
xdotool click 1; sleep 2; shot 6-clicked-orb
# Dragged, it moves.
xdotool mousemove 800 900; sleep 2
xdotool mousemove $SPOT mousedown 1; for i in $(seq 20); do xdotool mousemove_relative -- -20 10; sleep 0.04; done; xdotool mouseup 1; sleep 2; shot 7-dragged
NOW=$(xdotool getwindowgeometry --shell "$ORB" | awk -F= '/^X=/{x=$2} END{print x}'); echo "dragged: from $OX to $NOW"
check "dragging the orb moves it" "[ '$NOW' != '$OX' ]"

# Keys.
xdotool search --class xterm windowactivate 2>/dev/null; sleep 1
xdotool keydown alt; xdotool key grave; sleep 1.2; shot 8-keys-held; xdotool keyup alt; sleep 1.5; shot 9-keys-let-go
check "the key for your chats is heard" "[ $(says 'shortcut: ') -ge 1 ]"
check "holding it shows the panel" "[ $(says 'panel open') -ge 1 ]"
check "letting go opens one chat" "[ $(says 'opened: ') -ge 1 ]"
BEFORE=$(says 'panel open'); "$EXE" chats; sleep 2; shot 10-chats-command
check "'moonlet chats' opens the panel" "[ $(says 'panel open') -gt $BEFORE ]"
xdotool key Escape; sleep 1
"$EXE" hub; sleep 7; shot 11-hub
check "'moonlet hub' opens the hub" "xdotool search --pid $PID --onlyvisible --name Moonlet | grep -vqx '$ORB'"
"$EXE" & sleep 5; check "a second start leaves one running" "[ $(pgrep -xc moonlet) -eq 1 ]"

# A chat whose agent is killed in the middle of something goes.
cat > /tmp/kit/claude <<'SH'
#!/bin/bash
printf '{"hook_event_name":"UserPromptSubmit","session_id":"cccccccc-0000-4000-8000-000000000003","cwd":"/tmp/storefront","prompt":"Go"}' | setsid "$1" hook claude
sleep 600
SH
chmod +x /tmp/kit/claude; /tmp/kit/claude "$EXE" & GONE=$!
sleep 3; kill -9 $GONE; sleep 14
check "a chat whose agent is killed in the middle of something goes" "grep -q 'cccccccc gone' '$LOG'"
# Connected, as it's connected for real (this machine is thrown away after).
for a in claude codex cursor; do "$EXE" connect $a >> "$OUT/connect.txt" 2>&1; done
check "Claude Code's settings have Moonlet's hooks" "grep -q 'hook claude' ~/.claude/settings.json"
check "Codex's too" "grep -q 'hook codex' ~/.codex/hooks.json"
check "Grok Build's too" "grep -q 'hook cursor' ~/.cursor/hooks.json"
for a in claude codex cursor; do "$EXE" disconnect $a >> "$OUT/connect.txt" 2>&1; done
check "disconnecting takes every hook back out" "! grep -qs 'moonlet' ~/.claude/settings.json ~/.codex/hooks.json ~/.cursor/hooks.json"
check "it's still up after all of it" "kill -0 $PID 2>/dev/null"
ps -o %cpu=,rss= -p $PID | awk '{printf "the app: %s%% of a core, %d MB\n", $1, $2/1024}'
cp "$LOG" "$OUT/chats.log" 2>/dev/null; cp "$DATA/logs/hooks.log" "$OUT/hooks.log" 2>/dev/null
kill $PID 2>/dev/null; sleep 2
check "it closes cleanly" "! kill -0 $PID 2>/dev/null"

# The installers: the .deb installs and runs; the AppImage's hooks run the AppImage itself.
DEB=$(ls src-tauri/target/debug/bundle/deb/*.deb | head -1); IMAGE=$(ls src-tauri/target/debug/bundle/appimage/*.AppImage | head -1)
sudo apt-get install -y "./$DEB" > "$OUT/deb.txt" 2>&1
check "the .deb installs" "command -v moonlet > /dev/null"
# With Alt and the key above Tab taken, as GNOME takes it for itself: Alt and Q.
printf '"true"
  alt + grave
' > /tmp/kit/keys; xbindkeys -f /tmp/kit/keys; sleep 1; BEFORE=$(says 'shortcut: ')
moonlet > "$OUT/deb-app.log" 2>&1 & PID=$!; sleep 8; check "and what it installs runs" "kill -0 $PID 2>/dev/null"
xdotool search --class xterm windowactivate 2>/dev/null; sleep 1; xdotool keydown alt key q; sleep 1; xdotool keyup alt; sleep 1
check "a key the desktop keeps gives way to the next" "[ $(says 'shortcut: ') -gt $BEFORE ]"
kill $PID; pkill xbindkeys; sleep 2
"$IMAGE" --appimage-extract-and-run > "$OUT/image-app.log" 2>&1 & sleep 25; shot 12-appimage
check "the AppImage runs" "pgrep -f AppImage > /dev/null || pgrep -f 'usr/bin/moonlet' > /dev/null"
APPIMAGE="$PWD/$IMAGE" "$EXE" connect claude >> "$OUT/connect.txt" 2>&1
check "an AppImage's hooks run the AppImage itself" "grep -q 'AppImage\\\\\" hook claude' ~/.claude/settings.json"
APPIMAGE="$PWD/$IMAGE" "$EXE" disconnect claude >> "$OUT/connect.txt" 2>&1
# Every copy closed: one that's still open would take the next one's place.
pkill -f appimage_extracted; pkill -x moonlet; sleep 3; pgrep -fa 'usr/bin/moonlet|AppRun'
sleep 2
# On Wayland: through XWayland.
weston --backend=headless-backend.so --socket=wl-moonlet --xwayland --width=1600 --height=1000 --use-pixman > "$OUT/weston.log" 2>&1 & sleep 5
X=$(grep -o 'listening on display :[0-9]*' "$OUT/weston.log" | grep -o ':[0-9]*'); echo "XWayland is at '$X'"
rm -rf "$DATA"; export XDG_SESSION_TYPE=wayland WAYLAND_DISPLAY=wl-moonlet
DISPLAY=$X dbus-run-session -- "$EXE" > "$OUT/wayland-app.log" 2>&1 & sleep 10
check "on Wayland it starts and stays up" "pgrep -x moonlet > /dev/null"
check "and its orb is there" "DISPLAY=$X xwininfo -root -tree | grep -q '\"Moonlet\".*400x680'"
DISPLAY=$X xwininfo -root -tree | grep Moonlet
echo "$FAILED failed"; exit $FAILED

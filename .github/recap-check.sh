#!/usr/bin/env bash
# The year recap on a Mac (or Linux): the core's scan of made-up agent logs where this system keeps them, then every
# slide and its exported picture in WebKit. Run by mac.yml and linux.yml after the app is built (debug).
set -u
OUT="$PWD/recap-out"
mkdir -p "$OUT"
fail=0
check() { if eval "$2"; then echo "ok    $1"; else echo "FAIL  $1"; fail=1; fi; }

# A day the scan counts: the first of this month, or 1 December in early January, when the recap looks back.
if [ "$(date +%m)" = "01" ] && [ "$(date +%d)" -le 15 ]; then DAY="$(( $(date +%Y) - 1 ))-12-01"; else DAY="$(date +%Y-%m)-01"; fi

# A Claude Code chat in a Git repository under ~/Developer.
REPO="$HOME/Developer/storefront"
mkdir -p "$REPO/.git" "$REPO/web" "$HOME/.claude/projects/storefront"
cat > "$HOME/.claude/projects/storefront/a.jsonl" <<EOF
{"type":"user","isSidechain":false,"uuid":"u1","timestamp":"${DAY}T10:00:00Z","cwd":"$REPO/web","message":{"role":"user","content":"please add a cart"}}
{"type":"assistant","isSidechain":false,"timestamp":"${DAY}T10:02:00Z","message":{"model":"claude-opus-4-7","id":"m1","type":"message","role":"assistant","content":[{"type":"text","text":"ok"}],"usage":{"input_tokens":10,"output_tokens":1200,"cache_read_input_tokens":0,"cache_creation_input_tokens":0}}}
EOF

# A Claude app agent session, kept only as its audit stream, in the app's own folder.
if [ "$(uname)" = "Darwin" ]; then APP="$HOME/Library/Application Support/Claude"; else APP="${XDG_CONFIG_HOME:-$HOME/.config}/Claude"; fi
S="$APP/local-agent-mode-sessions/org/ws/local_b"
mkdir -p "$S"
cat > "$S/audit.jsonl" <<EOF
{"type":"user","uuid":"a1","session_id":"s","parent_tool_use_id":null,"message":{"role":"user","content":"why is it slow"},"_audit_timestamp":"${DAY}T11:00:00Z"}
{"type":"assistant","uuid":"a2","session_id":"s","parent_tool_use_id":null,"message":{"model":"claude-opus-4-7","id":"m2","type":"message","role":"assistant","content":[],"usage":{"input_tokens":1,"output_tokens":30}},"_audit_timestamp":"${DAY}T11:02:00Z"}
EOF

# The scan, as the app runs it, with Moonlet's own folder set aside (a debug build reads MOONLET_TEST_DIR).
BIN="src-tauri/target/debug/moonlet"
MOONLET_TEST_DIR="$OUT/data" "$BIN" wrapped > "$OUT/year.json" 2> "$OUT/scan.txt"
q() { python3 -c "import json,sys; y=json.load(open('$OUT/year.json')); print($1)"; }
check "the scan ran" "[ -s '$OUT/year.json' ]"
check "it found the day" "[ \"\$(q \"len(y['days'])\")\" -ge 1 ]"
check "both prompts, the chat's and the app session's" "[ \"\$(q \"y['words']['prompts']\")\" -ge 2 ]"
check "the project is named for its repository" "q \"[p['name'] for p in y['projects']]\" | grep -q storefront"
check "the app session's folder names no project" "! q \"[p['name'] for p in y['projects']]\" | grep -qi 'local_b\|claude'"

# Every slide in WebKit, from the dev server's made-up year.
pnpm dev --port 1420 --strictPort > "$OUT/vite.txt" 2>&1 &
VITE=$!
for _ in $(seq 1 60); do curl -s -o /dev/null http://localhost:1420/ && break; sleep 1; done
PW="$(mktemp -d)"
cp .github/recap-webkit.mjs "$PW/"
( cd "$PW" && npm init -y > /dev/null && npm i playwright --silent && if [ "$(uname)" = "Darwin" ]; then npx playwright install webkit; else npx playwright install --with-deps webkit; fi ) > "$OUT/playwright.txt" 2>&1
check "every slide plays and exports full size in WebKit" "node '$PW/recap-webkit.mjs' http://localhost:1420 '$OUT/webkit' > '$OUT/webkit.txt' 2>&1"
cat "$OUT/webkit.txt"
kill "$VITE" 2> /dev/null

exit $fail

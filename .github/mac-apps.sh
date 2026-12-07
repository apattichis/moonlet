#!/usr/bin/env bash
# The desktop apps a Mac user runs agents in, installed as people install them, for mac-user-check.sh: the Claude app,
# and the apps Codex runs in. Each is let through as if opened once from the Applications folder (no download warning).
set -u
brew search --cask codex chatgpt claude 2>/dev/null | head -20
for app in claude chatgpt codex-app cursor; do
  brew install --cask --quiet "$app" > /dev/null 2>&1 && echo "installed $app" || echo "no cask $app"
done
for a in /Applications/Claude.app /Applications/ChatGPT.app /Applications/Codex.app /Applications/Cursor.app "/Applications/Grok Build.app"; do
  [ -d "$a" ] && xattr -dr com.apple.quarantine "$a" 2>/dev/null && echo "ready: $a"
done
exit 0

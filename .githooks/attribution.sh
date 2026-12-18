#!/bin/sh
# Shared check for commit-msg and pre-push: refuse tool attribution in commit
# messages (AGENTS.md conventions: credit people only, never a tool).
# Reads a message on stdin; prints offending lines and exits 1 when found.
grep -inE '^[[:space:]]*co-authored-by:.*(claude|codex|openai|anthropic|chatgpt|copilot|gemini|noreply@anthropic\.com)|generated (with|by) .*(claude|codex|chatgpt|copilot|gemini)|🤖'
[ $? -eq 0 ] && exit 1
exit 0

#!/usr/bin/env bash
# Run after make web. Set WIDTH or comma-separated STATES to narrow the pass.
set -euo pipefail
cd "$(dirname "$0")/../.."
tmp="$(mktemp -d)"
port="${PORT:-18717}"
base="http://127.0.0.1:$port"
out="${MOBILE_OUT:-bin/mobile}"
mkdir -p "$out"
trap 'if [[ -n "${pid:-}" ]]; then kill "$pid" 2>/dev/null || true; fi; rm -rf "$tmp"' EXIT
go build -o "$tmp/akkoord" ./cmd/akkoord
invite="$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -new-workspace Review)"
"$tmp/akkoord" -addr "127.0.0.1:$port" -data "$tmp/db" 2>"$tmp/log" & pid=$!
for _ in $(seq 50); do curl -fs "$base/healthz" >/dev/null && break; sleep 0.1; done
kill -0 "$pid"
CDP_PORT="${CDP_PORT:-19717}" node test/e2e/mobile.mjs "$base" "$invite" "$out"

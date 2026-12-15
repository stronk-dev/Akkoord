#!/usr/bin/env bash
# Build, start a throwaway server, create two invites, run the browser test.
set -euo pipefail
cd "$(dirname "$0")/../.."
tmp="$(mktemp -d)"; port="${PORT:-18091}"; base="http://127.0.0.1:$port"
trap 'kill $pid 2>/dev/null || true; rm -rf "$tmp"' EXIT
go build -o "$tmp/akkoord" ./cmd/akkoord
inv1="$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -new-workspace Testband)"
inv2="$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base")"
"$tmp/akkoord" -addr "127.0.0.1:$port" -data "$tmp/db" 2>"$tmp/log" & pid=$!
for _ in $(seq 50); do curl -fs "$base/healthz" >/dev/null && break; sleep 0.1; done
node test/e2e/band.mjs "$base" "$inv1" "$inv2"
inv1="$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -new-workspace Songband)"
inv2="$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -workspace-id 2)"
node test/e2e/songs.mjs "$base" "$inv1" "$inv2"

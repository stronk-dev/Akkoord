#!/usr/bin/env bash
# Build, start a throwaway server, create two invites, run the browser test.
set -euo pipefail
cd "$(dirname "$0")/../.."
tmp="$(mktemp -d)"; port="${PORT:-18091}"; base="http://127.0.0.1:$port"
noff_pid=
signin_pid=
admin_pid=
trap 'kill $pid $noff_pid $signin_pid $admin_pid 2>/dev/null || true; rm -rf "$tmp"' EXIT
go build -o "$tmp/akkoord" ./cmd/akkoord
inv1="$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -new-workspace Testband)"
"$tmp/akkoord" -addr "127.0.0.1:$port" -data "$tmp/db" 2>"$tmp/log" & pid=$!
for _ in $(seq 50); do curl -fs "$base/healthz" >/dev/null && break; sleep 0.1; done
node test/e2e/band.mjs "$base" "$inv1"
inv1="$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -new-workspace Songband)"
inv2="$("$tmp/akkoord" invite -direct -data "$tmp/db" -base-url "$base" -workspace-id 2)"
node test/e2e/songs.mjs "$base" "$inv1" "$inv2"
node test/e2e/play.mjs "$base"
inv1="$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -new-workspace Opnameband)"
inv2="$("$tmp/akkoord" invite -direct -data "$tmp/db" -base-url "$base" -workspace-id 3)"
node test/e2e/recordings.mjs "$base" "$inv1" "$inv2"
# The same app on a server without ffmpeg (its own port and data): the browser-only path.
noff=$((port + 1)); mkdir -p "$tmp/noff"
noff_inv="$("$tmp/akkoord" invite -data "$tmp/noff/db" -base-url "http://127.0.0.1:$noff" -new-workspace Zonderband)"
"$tmp/akkoord" -addr "127.0.0.1:$noff" -data "$tmp/noff/db" -ffmpeg none -ffprobe none 2>"$tmp/noff/log" & noff_pid=$!
for _ in $(seq 50); do curl -fs "http://127.0.0.1:$noff/healthz" >/dev/null && break; sleep 0.1; done
node test/e2e/recnoff.mjs "http://127.0.0.1:$noff" "$noff_inv"
kill $noff_pid 2>/dev/null || true
node test/e2e/recordingdates.mjs "$base" "$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -workspace-id 3 -direct)"
inv4="$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -new-workspace Oefenband)"
inv5="$("$tmp/akkoord" invite -direct -data "$tmp/db" -base-url "$base" -workspace-id 4)"
node test/e2e/practice.mjs "$base" "$inv4" "$inv5"
inv1="$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -new-workspace Overlegband)"
inv2="$("$tmp/akkoord" invite -direct -data "$tmp/db" -base-url "$base" -workspace-id 5)"
node test/e2e/overleg.mjs "$base" "$inv1" "$inv2"
import_inv="$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -new-workspace Importband)"
node test/e2e/import.mjs "$base" "$import_inv"
node test/e2e/chords.mjs "$base" "$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -new-workspace Schemaband)"
inv1="$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -new-workspace Ankerband)"
node test/e2e/anchor.mjs "$base" "$inv1"
node test/e2e/recformats.mjs "$base" "$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -new-workspace Formaatband)"
inv1="$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -new-workspace Sociaalband)"
inv2="$("$tmp/akkoord" invite -direct -data "$tmp/db" -base-url "$base" -workspace-id 10)"  # Sociaalband: the tenth band created above
inv3="$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -new-workspace Buurband)"
node test/e2e/social.mjs "$base" "$inv1" "$inv2" "$inv3"
node test/e2e/align.mjs "$base" "$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -new-workspace Uitlijnband)"
# The recording editor (its own band, after every test that counts workspace ids).
node test/e2e/recedit.mjs "$base" "$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -new-workspace Montageband)"
node test/e2e/reeks.mjs "$base" "$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -new-workspace Reeksband)"
node test/e2e/search.mjs "$base" "$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -new-workspace Zoekband)"
# Embedded YouTube/Spotify players, against stubs of their APIs (no network).
node test/e2e/embed.mjs "$base" "$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -new-workspace Spelerband)"
review="$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -new-workspace Reviewband)"
other="$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -new-workspace Andereband)"
node test/e2e/review.mjs "$base" "$review" "$other"
# Membership tiers: aanhang, invaller, approvals by a second lid (DESIGN §10).
node test/e2e/tiers.mjs "$base" "$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -new-workspace Tierband)"
# One person in several bands, and signing in by code (docs/BANDS.md).
b1="$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -new-workspace Wolven)"
b2="$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -new-workspace Koperkapel)"
ws1="$(sqlite3 "$tmp/db" "SELECT id FROM workspaces WHERE name='Wolven'")"
ws2="$(sqlite3 "$tmp/db" "SELECT id FROM workspaces WHERE name='Koperkapel'")"
node test/e2e/bands.mjs "$base" "$b1" "$b2" "$("$tmp/akkoord" invite -direct -data "$tmp/db" -base-url "$base" -workspace-id "$ws2")" \
  "$("$tmp/akkoord" invite -direct -data "$tmp/db" -base-url "$base" -workspace-id "$ws1")" "$tmp/db"
# Gespeeld from the night's recording (its own band; ws id looked up, not counted).
played1="$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -new-workspace Gespeeldband)"
pws="$(sqlite3 "$tmp/db" "SELECT id FROM workspaces WHERE name='Gespeeldband'")"
node test/e2e/played.mjs "$base" "$played1" "$("$tmp/akkoord" invite -direct -data "$tmp/db" -base-url "$base" -workspace-id "$pws")"
# A song's Opnames panel in Liedjes (its own band; ws id looked up, not counted).
sr1="$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -new-workspace Liedopnameband)"
node test/e2e/songrecs.mjs "$base" "$sr1" "$("$tmp/akkoord" invite -direct -data "$tmp/db" -base-url "$base" -workspace-id "$(sqlite3 "$tmp/db" "SELECT id FROM workspaces WHERE name='Liedopnameband'")")"
# Nu speelt: the expanded mini player, its context timeline and the player keys (its own band).
node test/e2e/player.mjs "$base" "$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -new-workspace Spelerband)"
# Availability across bands (docs/BANDS.md §13): Sanne in De Wolven and De Kraaien.
aw="$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -new-workspace "De Wolven")"
ak="$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -new-workspace "De Kraaien")"
node test/e2e/availability.mjs "$base" "$aw" "$ak" \
  "$("$tmp/akkoord" invite -direct -data "$tmp/db" -base-url "$base" -workspace-id "$(sqlite3 "$tmp/db" "SELECT id FROM workspaces WHERE name='De Wolven'")")" \
  "$("$tmp/akkoord" invite -direct -data "$tmp/db" -base-url "$base" -workspace-id "$(sqlite3 "$tmp/db" "SELECT id FROM workspaces WHERE name='De Kraaien'")")"
# Session photos and videos (docs/SESSION_PHOTOS.md), in a band of their own.
fb="$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -new-workspace Fotoband)"
fbws="$(sqlite3 "$tmp/db" "SELECT id FROM workspaces WHERE name='Fotoband'")"
node test/e2e/photos.mjs "$base" "$fb" "$("$tmp/akkoord" invite -direct -data "$tmp/db" -base-url "$base" -workspace-id "$fbws")"
# Signing in without a device (DESIGN §6.3): passkeys need a domain, so this
# runs on its own server at localhost with -public-url (its own port and data).
sp=$((port + 2)); sb="http://localhost:$sp"; mkdir -p "$tmp/signin"; sdb="$tmp/signin/db"
w1="$("$tmp/akkoord" invite -data "$sdb" -base-url "$sb" -new-workspace Wolven)"
k1="$("$tmp/akkoord" invite -data "$sdb" -base-url "$sb" -new-workspace Koperkapel)"
"$tmp/akkoord" -addr "127.0.0.1:$sp" -data "$sdb" -public-url "$sb" 2>"$tmp/signin/log" & signin_pid=$!
for _ in $(seq 50); do curl -fs "$sb/healthz" >/dev/null && break; sleep 0.1; done
node test/e2e/signin.mjs "$sb" "$w1" "$("$tmp/akkoord" invite -direct -data "$sdb" -base-url "$sb" -workspace-id 1)" \
  "$("$tmp/akkoord" invite -direct -data "$sdb" -base-url "$sb" -workspace-id 1)" "$k1" \
  "$("$tmp/akkoord" invite -direct -data "$sdb" -base-url "$sb" -workspace-id 2)" "$sdb"
kill $signin_pid 2>/dev/null || true
# Server admin (DESIGN §6.4): a fresh server of its own (no admin yet; pauses
# and the access mode must not touch the other tests).
ap=$((port + 3)); ab="http://127.0.0.1:$ap"; mkdir -p "$tmp/admin"; adb="$tmp/admin/db"
a1="$("$tmp/akkoord" invite -data "$adb" -base-url "$ab" -new-workspace Wolven)"
"$tmp/akkoord" -addr "127.0.0.1:$ap" -data "$adb" 2>"$tmp/admin/log" & admin_pid=$!
for _ in $(seq 50); do curl -fs "$ab/healthz" >/dev/null && break; sleep 0.1; done
node test/e2e/admin.mjs "$ab" "$a1" "$("$tmp/akkoord" invite -direct -data "$adb" -base-url "$ab" -workspace-id 1)" "$tmp/akkoord" "$adb"
kill $admin_pid 2>/dev/null || true
inv3="$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -new-workspace Offband)"
# The offline test stops this server and starts its own on the same port and data.
SERVER_PID=$pid node test/e2e/offline.mjs "$base" "$inv3" "$tmp/akkoord" "$tmp/db" "127.0.0.1:$port"

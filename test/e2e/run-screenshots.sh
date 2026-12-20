#!/usr/bin/env bash
# make screenshots: a fresh server with a demo band (original and
# public-domain songs from testdata/ only), README screenshots into docs/img/.
# Optional: with ImageMagick (magick) on PATH the PNGs are reduced to 256
# colours, which keeps them small enough to commit.
set -euo pipefail
# One time zone for the server, the seeding and the browser (screenshots.mjs).
# The band members who seeded stay as dots in the top bar for the whole run
# (-presence-grace), however long the capture takes.
export TZ=Europe/Amsterdam
cd "$(dirname "$0")/../.."
tmp="$(mktemp -d)"
port="${PORT:-18727}"
base="http://127.0.0.1:$port"
out="${SHOTS_OUT:-docs/img}"
trap 'if [[ -n "${pid:-}" ]]; then kill "$pid" 2>/dev/null || true; fi; rm -rf "$tmp"' EXIT
go build -o "$tmp/akkoord" ./cmd/akkoord
invite="$("$tmp/akkoord" invite -data "$tmp/db" -base-url "$base" -new-workspace "De Demoband")"
"$tmp/akkoord" -addr "127.0.0.1:$port" -data "$tmp/db" -ffmpeg none -ffprobe none -presence-grace 2h 2>"$tmp/log" & pid=$!
for _ in $(seq 50); do curl -fs "$base/healthz" >/dev/null && break; sleep 0.1; done
kill -0 "$pid"
mkdir -p "$tmp/shots"
E2E_TMP="$tmp" CDP_PORT="${CDP_PORT:-19727}" node test/e2e/screenshots.mjs "$base" "$invite" "$tmp/shots" "$tmp/akkoord" "$tmp/db"
mkdir -p "$out"
for f in "$tmp"/shots/*.png; do
  if command -v magick >/dev/null; then
    magick "$f" -strip +dither -colors 256 "PNG8:$out/$(basename "$f")"
  else
    cp "$f" "$out/"
  fi
done
command -v magick >/dev/null || echo "no ImageMagick: PNGs copied unreduced (install it to keep docs/img small)"
ls -l "$out"

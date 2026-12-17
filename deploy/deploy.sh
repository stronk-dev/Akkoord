#!/usr/bin/env bash
# Build akkoord for Linux and install it on a host over SSH.
#
#   deploy/deploy.sh [user@]host [dir]
#
# Parameters (args win over env, env wins over deploy/deploy.env):
#   DEPLOY_HOST   ssh target                      (required)
#   DEPLOY_DIR    where the binary lives          (default /var/www/akkoord)
#   AKKOORD_ADDR  listen address for the service  (default 127.0.0.1:8080)
#   AKKOORD_URL   public URL (https://host): passkeys use its host as relying party
#   GOARCH        target architecture             (default amd64)
#
# Creates the system user "akkoord" if missing, installs/updates the systemd
# unit "akkoord" (data in /var/lib/akkoord) and restarts it. The reverse proxy and TLS are set up separately.
# For Nginx, keep client_max_body_size 32m in the location for
# /api/recordings/{id}/chunk only. The browser sends 16 MiB per PUT.
# A proxy 413 leaves the upload at 0% even while local analysis progresses.
# Reports whether ffmpeg is on the host (optional, for recordings; not installed by this script).
set -euo pipefail
cd "$(dirname "$0")/.."

source deploy/env.sh

DEPLOY_HOST="${1:-${DEPLOY_HOST:-}}"
DEPLOY_DIR="${2:-$DEPLOY_DIR}"
GOARCH="${GOARCH:-amd64}"

if [[ -z "$DEPLOY_HOST" ]]; then
  echo "usage: $0 [user@]host [dir]   (or set DEPLOY_HOST / deploy/deploy.env)" >&2
  exit 2
fi

out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT

VERSION="$(deploy/version.sh)"
echo "==> building linux/$GOARCH ($VERSION)"
CGO_ENABLED=0 GOOS=linux GOARCH="$GOARCH" \
  go build -trimpath -ldflags "-s -w -X github.com/stronk-dev/akkoord/internal/version.Version=$VERSION" -o "$out/akkoord" ./cmd/akkoord
sed -e "s|@DEPLOY_DIR@|$DEPLOY_DIR|g" -e "s|@ADDR@|$AKKOORD_ADDR|g" -e "s|@URL@|${AKKOORD_URL:-}|g" \
  deploy/akkoord.service.in > "$out/akkoord.service"

echo "==> uploading to $DEPLOY_HOST:$DEPLOY_DIR"
ssh "$DEPLOY_HOST" "mkdir -p '$DEPLOY_DIR'"
rsync -az "$out/akkoord" "$DEPLOY_HOST:$DEPLOY_DIR/akkoord.new"
rsync -az "$out/akkoord.service" "$DEPLOY_HOST:$DEPLOY_DIR/akkoord.service"

echo "==> installing and restarting"
ssh "$DEPLOY_HOST" "set -e
  cd '$DEPLOY_DIR'
  # Older installations could pin private audio to the app host. Leave
  # their running app intact until the operator reviews that change.
  if [ -f /etc/akkoord-storage/config.json ]; then
    python3 -c 'import json,sys; c=json.load(sys.stdin); sys.exit(0 if not c.get(\"enabled\") or c.get(\"allow_private\") is True else 1)' </etc/akkoord-storage/config.json || {
      echo 'Review legacy storage scope in deploy/storage/README.md. Keeping the current binary.' >&2
      exit 1
    }
  fi
  # Older units use DynamicUser. Release that temporary identity before
  # checking for the permanent account used by the service and invite CLI.
  if systemctl show -p DynamicUser --value akkoord | grep -qx yes; then
    systemctl stop akkoord
    trap 'systemctl start akkoord' EXIT
  fi
  id akkoord >/dev/null 2>&1 || useradd --system --user-group --no-create-home --home-dir /var/lib/akkoord --shell /usr/sbin/nologin akkoord
  # systemd moves the old private StateDirectory on restart. An id-mapped
  # directory can otherwise stay owned by nobody outside the service.
  if [ -L /var/lib/akkoord ] && [ -d /var/lib/private/akkoord ]; then
    chown -R akkoord:akkoord /var/lib/private/akkoord
  fi
  # The bar in open pages, Akkoord wordt bijgewerkt (the running binary sets
  # it, so the database is not migrated early; older binaries skip it). It
  # ends by itself after 15 minutes if this deploy stops half-way.
  if [ -x akkoord ] && [ -f '$AKKOORD_DATA' ] && runuser -u akkoord -- ./akkoord admin notice -data '$AKKOORD_DATA' -message 'Akkoord wordt bijgewerkt. Zo weer terug.' -minutes 15 >/dev/null 2>&1; then
    sleep 6 # the server checks for it every 5 seconds
  fi
  if [ -f '$AKKOORD_DATA' ]; then
    echo '==> testing migrations on a private copy'
    runuser -u akkoord -- ./akkoord.new -check-migrations -data '$AKKOORD_DATA' || {
      echo 'Migration check failed. Keeping the current binary.' >&2
      runuser -u akkoord -- ./akkoord admin notice -data '$AKKOORD_DATA' -clear >/dev/null 2>&1 || true
      exit 1
    }
  fi
  mv -f akkoord.new akkoord
  if ! cmp -s akkoord.service /etc/systemd/system/akkoord.service; then
    install -m 0644 akkoord.service /etc/systemd/system/akkoord.service
    systemctl daemon-reload
    systemctl enable akkoord
  fi
  systemctl restart akkoord
  trap - EXIT
  # A newly started process can be active before it binds the socket.
  for attempt in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
    if curl -fs --max-time 2 -o /dev/null 'http://$AKKOORD_ADDR/healthz'; then break; fi
    if systemctl is-failed --quiet akkoord; then break; fi
    sleep 1
  done
  if ! runuser -u akkoord -- test -w '$AKKOORD_DATA' || ! runuser -u akkoord -- test -w /var/lib/akkoord; then
    echo 'Invite CLI cannot write the Akkoord database or its directory' >&2
    exit 1
  fi
  systemctl is-active akkoord && curl -fsS --max-time 3 'http://$AKKOORD_ADDR/healthz' || { journalctl -u akkoord -n 30 --no-pager; exit 1; }
  runuser -u akkoord -- ./akkoord admin notice -data '$AKKOORD_DATA' -clear >/dev/null 2>&1 || true"

# Optional: with ffmpeg on the host the server makes listening proxies, zoomable
# waveforms and condensed renders of recordings (DESIGN §9). Never installed here.
if ssh "$DEPLOY_HOST" "command -v ffmpeg >/dev/null && command -v ffprobe >/dev/null"; then
  echo "==> ffmpeg found on the host: recordings get server proxies, peaks and renders"
else
  echo "==> no ffmpeg on the host: recordings are analysed and exported in the browser only."
  echo "    To enable the server side: ssh $DEPLOY_HOST 'apt install ffmpeg' (then restart: systemctl restart akkoord)"
fi

# Follow an existing managed installation. Never provision or activate on a
# plain app deployment. Do not silently report success if the update fails.
managed=$(ssh "$DEPLOY_HOST" 'if test -f /opt/akkoord-stems/managed.json && test -f /etc/systemd/system/akkoord-stems.service; then echo installed; else echo absent; fi')
if [[ $managed == installed ]]; then
  echo "==> updating the managed Partijen worker"
  env -u STEMS_WORKSPACE -u STEMS_CONFIRM -u STEMS_DEVICES \
    DEPLOY_HOST="$DEPLOY_HOST" DEPLOY_DIR="$DEPLOY_DIR" AKKOORD_ADDR="$AKKOORD_ADDR" \
    deploy/stems.sh update || {
      echo "App deployed, worker update failed. Inspect make stems before retrying." >&2
      exit 1
    }
else
  echo "==> no managed Partijen worker (optional: make stems-setup STEMS_DEVICES=cuda)"
fi
# Ordinary deployment never pairs a storage destination. A disconnected
# storage host must not hold up the app. Refresh only managed installations.
if [[ -n ${STORAGE_HOST:-} && ${STORAGE_FOLLOW:-yes} != no ]]; then
  echo "==> checking managed storage over SSH from this deploy machine"
  DEPLOY_HOST="$DEPLOY_HOST" deploy/storage.sh follow || {
    echo "App deployed. Storage update pending. Check make storage and retry with make storage ACTION=upgrade." >&2
  }
fi
echo "==> deployed"

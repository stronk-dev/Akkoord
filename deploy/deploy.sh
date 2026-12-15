#!/usr/bin/env bash
# Build akkoord for Linux and install it on a host over SSH.
#
#   deploy/deploy.sh [user@]host [dir]
#
# Parameters (args win over env, env wins over deploy/deploy.env):
#   DEPLOY_HOST   ssh target                      (required)
#   DEPLOY_DIR    where the binary lives          (default /var/www/akkoord)
#   AKKOORD_ADDR  listen address for the service  (default 127.0.0.1:8080)
#   GOARCH        target architecture             (default amd64)
#
# Installs/updates the systemd unit "akkoord" (data in /var/lib/akkoord) and
# restarts it. The reverse proxy and TLS are set up separately.
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ -f deploy/deploy.env ]]; then
  # Only fill variables that are not already set in the environment.
  while IFS='=' read -r k v; do
    [[ -z "$k" || "$k" == \#* ]] && continue
    [[ -z "${!k:-}" ]] && export "$k=$v"
  done < deploy/deploy.env
fi

DEPLOY_HOST="${1:-${DEPLOY_HOST:-}}"
DEPLOY_DIR="${2:-${DEPLOY_DIR:-/var/www/akkoord}}"
AKKOORD_ADDR="${AKKOORD_ADDR:-127.0.0.1:8080}"
GOARCH="${GOARCH:-amd64}"

if [[ -z "$DEPLOY_HOST" ]]; then
  echo "usage: $0 [user@]host [dir]   (or set DEPLOY_HOST / deploy/deploy.env)" >&2
  exit 2
fi

out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT

echo "==> building linux/$GOARCH"
CGO_ENABLED=0 GOOS=linux GOARCH="$GOARCH" \
  go build -trimpath -ldflags "-s -w" -o "$out/akkoord" ./cmd/akkoord
sed -e "s|@DEPLOY_DIR@|$DEPLOY_DIR|g" -e "s|@ADDR@|$AKKOORD_ADDR|g" \
  deploy/akkoord.service.in > "$out/akkoord.service"

echo "==> uploading to $DEPLOY_HOST:$DEPLOY_DIR"
ssh "$DEPLOY_HOST" "mkdir -p '$DEPLOY_DIR'"
rsync -az "$out/akkoord" "$DEPLOY_HOST:$DEPLOY_DIR/akkoord.new"
rsync -az "$out/akkoord.service" "$DEPLOY_HOST:$DEPLOY_DIR/akkoord.service"

echo "==> installing and restarting"
ssh "$DEPLOY_HOST" "set -e
  cd '$DEPLOY_DIR'
  mv -f akkoord.new akkoord
  if ! cmp -s akkoord.service /etc/systemd/system/akkoord.service; then
    install -m 0644 akkoord.service /etc/systemd/system/akkoord.service
    systemctl daemon-reload
    systemctl enable akkoord
  fi
  systemctl restart akkoord
  sleep 1
  systemctl is-active akkoord
  curl -fsS 'http://$AKKOORD_ADDR/healthz' || { journalctl -u akkoord -n 30 --no-pager; exit 1; }"

echo "==> deployed"

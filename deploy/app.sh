#!/usr/bin/env bash
# App step, invoked by deploy.sh with validated arguments.
set -euo pipefail
mode="${1:?missing deployment mode}"
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT

VERSION="$(deploy/version.sh)"
echo "==> building linux/$GOARCH ($VERSION)"
CGO_ENABLED=0 GOOS=linux GOARCH="$GOARCH" \
  go build -buildvcs=false -trimpath -ldflags "-s -w -X github.com/stronk-dev/akkoord/internal/version.Version=$VERSION" -o "$out/akkoord" ./cmd/akkoord
machines=${AKKOORD_MACHINES_LISTEN:-}
[[ $machines == off ]] && machines=''
machines_pattern='^[][0-9a-fA-F.:,]+$'
[[ -z $machines || $machines =~ $machines_pattern ]] || { echo 'AKKOORD_MACHINES_LISTEN must be ip:port[,ip:port] or off' >&2; exit 2; }
sed -e "s|@DEPLOY_DIR@|$DEPLOY_DIR|g" -e "s|@ADDR@|$AKKOORD_ADDR|g" -e "s|@URL@|${AKKOORD_URL:-}|g" \
  -e "s|@MACHINES@|${machines}|g" \
  deploy/akkoord.service.in > "$out/akkoord.service"

# Check the running executable too. A failed restart can leave new files
# on disk with an old or dead process. An inactive install needs repair.
checksum() {
  if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1
}
binary=$(checksum "$out/akkoord")
unit=$(checksum "$out/akkoord.service")
state=$(ssh "$DEPLOY_HOST" "set -eu
  if ! test -x '$DEPLOY_DIR/akkoord'; then echo install
  elif ! echo '$binary  $DEPLOY_DIR/akkoord' | sha256sum -c --status ||
       ! echo '$unit  /etc/systemd/system/akkoord.service' | sha256sum -c --status; then echo update
  elif systemctl is-active --quiet akkoord &&
       test '$DEPLOY_DIR/akkoord' -ef /proc/\$(systemctl show -p MainPID --value akkoord)/exe &&
       curl -fs --max-time 3 -o /dev/null 'http://$AKKOORD_ADDR/healthz'; then echo unchanged
  else echo repair; fi")
case "$state" in
  unchanged) echo "App unchanged and healthy. No restart."; exit 0 ;;
  install|update|repair) echo "App: $state (start or restart required)." ;;
  *) echo 'Could not inspect the app.' >&2; exit 1 ;;
esac
if [[ $mode == preview ]]; then exit 0; fi
[[ $mode == follow ]] || exit 2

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
  systemctl is-active akkoord && curl -fsS --max-time 3 'http://$AKKOORD_ADDR/healthz' || { echo 'App health failed. Inspect the service journal on the app host.' >&2; exit 1; }
  runuser -u akkoord -- ./akkoord admin notice -data '$AKKOORD_DATA' -clear >/dev/null 2>&1 || true"

# Optional: with ffmpeg on the host the server makes listening proxies, zoomable
# waveforms and condensed renders of recordings (DESIGN §9). Never installed here.
if ssh "$DEPLOY_HOST" "command -v ffmpeg >/dev/null && command -v ffprobe >/dev/null"; then
  echo "==> ffmpeg found on the host: recordings get server proxies, peaks and renders"
else
  echo "==> no ffmpeg on the host: recordings are analysed and exported in the browser only."
  echo "    To enable the server side: ssh $DEPLOY_HOST 'apt install ffmpeg' (then restart: systemctl restart akkoord)"
fi

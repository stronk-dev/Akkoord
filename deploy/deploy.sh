#!/usr/bin/env bash
# Build akkoord for Linux and install it on a host over SSH.
#
#   deploy/deploy.sh [--plan] [user@]host [dir]
#
# Parameters (args win over env, env wins over deploy/deploy.env):
#   DEPLOY_HOST   ssh target                      (required)
#   DEPLOY_DIR    where the binary lives          (default /var/www/akkoord)
#   AKKOORD_ADDR  listen address for the service  (default 127.0.0.1:8080)
#   AKKOORD_URL   public URL (https://host): passkeys use its host as relying party
#   GOARCH        target architecture             (default amd64)
#   AKKOORD_MACHINES_LISTEN  private machine listener (default 127.0.0.1:42090; off closes it; make machine)
#
# Creates the system user "akkoord" if missing, installs/updates the systemd
# unit "akkoord" (data in /var/lib/akkoord) and restarts it. The reverse proxy and TLS are set up separately.
# For Nginx, keep client_max_body_size 32m in the location for
# /api/recordings/{id}/chunk only. The browser sends 16 MiB per PUT.
# A proxy 413 leaves the upload at 0% even while local analysis progresses.
# Reports whether ffmpeg is on the host (optional, for recordings; not installed by this script).
set -euo pipefail
cd "$(dirname "$0")/.."

roles=${DEPLOY_ROLES-app,compute,storage}
mode=follow
if [[ ${1:-} == --plan ]]; then mode=preview; shift; fi
source deploy/env.sh

DEPLOY_HOST="${1:-${DEPLOY_HOST:-}}"
DEPLOY_DIR="${2:-$DEPLOY_DIR}"
GOARCH="${GOARCH:-amd64}"

if [[ -z "$DEPLOY_HOST" ]]; then
  echo "usage: $0 [user@]host [dir]   (or set DEPLOY_HOST / deploy/deploy.env)" >&2
  exit 2
fi

reject() { echo "deploy: $1" >&2; exit 2; }
(( $# <= 2 )) || reject 'unexpected argument'
[[ $roles =~ ^(app|compute|storage)(,(app|compute|storage))*$ ]] ||
  reject 'choose DEPLOY_ROLES=app,compute,storage or a comma-separated subset'
host='^([a-zA-Z0-9._][a-zA-Z0-9._-]*@)?([a-zA-Z0-9_][a-zA-Z0-9_.-]*|[0-9a-fA-F:]+|\[[0-9a-fA-F:]+\])$'
address='^([a-zA-Z0-9_.-]+|\[[0-9a-fA-F:.]+\])?:[0-9]{1,5}$'
url='^https?://([a-zA-Z0-9_.-]+|\[[0-9a-fA-F:.]+\])(:[0-9]{1,5})?/?$'
[[ $DEPLOY_HOST =~ $host ]] || reject 'invalid SSH target'
[[ $DEPLOY_DIR =~ ^/[a-zA-Z0-9_./+-]+$ && $DEPLOY_DIR/ != */../* && $DEPLOY_DIR/ != */./* && $DEPLOY_DIR != *//* ]] ||
  reject 'use an absolute deploy directory without spaces'
[[ $AKKOORD_ADDR =~ $address ]] || reject 'invalid listen address'
[[ -z ${AKKOORD_URL:-} || $AKKOORD_URL =~ $url ]] || reject 'expected a public HTTP(S) origin'
export DEPLOY_HOST DEPLOY_DIR GOARCH AKKOORD_ADDR AKKOORD_DATA AKKOORD_URL AKKOORD_MACHINES_LISTEN

selected() { [[ ,$roles, == *,"$1",* ]]; }
failed=0
result() {
  echo "[$1] $2"
  if [[ $2 == failed* ]]; then
    failed=1
    echo "  After inspection, retry: make deploy DEPLOY_ROLES=$1"
  fi
}
echo "==> $mode ($roles)"
app_ok=yes
if ! selected app; then
  result app 'skipped (not selected)'
elif bash deploy/app.sh "$mode"; then
  result app "$mode OK"
else
  result app 'failed (check app health, schema and service journal)'
  app_ok=no
fi

# Worker-only retries may come from a different checkout. Query the actual
# running app, without opening the database. A full update builds all selected
# roles against the same contracts, including the first upgrade from older apps.
compatible() {
  selected app && return 0
  local expected
  case "$1" in
    compute) expected='compute=mel-ht-v1' ;;
    storage) expected='storage=/storage/v1/' ;;
  esac
  ssh "$DEPLOY_HOST" "set -eu
    systemctl is-active --quiet akkoord
    pid=\$(systemctl show -p MainPID --value akkoord)
    test '$DEPLOY_DIR/akkoord' -ef /proc/\$pid/exe
    runuser -u akkoord -- '$DEPLOY_DIR/akkoord' -worker-protocols 2>/dev/null" | grep -Fxq "$expected"
}
for role in compute storage; do
  if ! selected "$role"; then
    result "$role" 'skipped (not selected)'
  elif [[ $app_ok != yes ]]; then
    result "$role" 'skipped (app failed, retry the full deployment once fixed)'
  elif [[ $role == storage && ( -z ${STORAGE_HOST:-} || ${STORAGE_FOLLOW:-yes} == no ) ]]; then
    result storage 'skipped (storage follow disabled or unconfigured)'
  elif [[ $role == compute ]]; then
    if ! managed=$(ssh "$DEPLOY_HOST" 'if test -f /opt/akkoord-stems/managed.json && test -f /etc/systemd/system/akkoord-stems.service; then echo installed; else echo absent; fi'); then
      result compute 'failed (cannot inspect installation)'
    elif [[ $managed == absent ]]; then
      result compute 'skipped (no managed Partijen installation)'
    elif [[ $managed != installed ]]; then
      result compute 'failed (unknown installation)'
    elif ! compatible compute; then
      result compute 'failed (unknown or incompatible app protocol, deploy the matching app first)'
    elif env -u STEMS_WORKSPACE -u STEMS_CONFIRM -u STEMS_DEVICES deploy/stems.sh "$mode"; then
      result compute "$mode OK"
    else
      result compute 'failed (inspect make stems)'
    fi
  elif ! compatible storage; then
    result storage 'failed (unknown or incompatible app protocol, deploy the matching app first)'
  elif report=$(deploy/storage.sh "$mode"); then
    echo "$report"
    if [[ $report == *'Skipping maintenance.'* ]]; then
      result storage 'skipped (disabled or revoked)'
    else
      result storage "$mode OK"
    fi
  else
    echo "$report"
    result storage 'failed (inspect make storage)'
  fi
done
exit "$failed"

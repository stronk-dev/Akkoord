#!/usr/bin/env bash
# Build akkoord for Linux and install it on a host over SSH.
#
#   deploy/deploy.sh [--plan] [user@]host [dir]
#
# Parameters (args win over env, env wins over deploy/deploy.env):
#   DEPLOY_HOST   ssh target                      (required)
#   DEPLOY_DIR    where the binary lives          (default /var/www/akkoord)
#   AKKOORD_ADDR  listen address for the service  (default 127.0.0.1:8080)
#   AKKOORD_PUBLIC_URL  public URL (https://host): passkeys use its host as relying party (old name AKKOORD_URL still read)
#   GOARCH        target architecture             (default amd64)
#   AKKOORD_MACHINES_LISTEN  private machine listener (default 127.0.0.1:42090; off closes it; make machine)
#   MACHINE_HOSTS  linked machines upgraded after the app ([user@]host, space- or comma-separated)
#   DEPLOY_ROLES   app,machines (default) or one of them
#
# Creates the system user "akkoord" if missing, installs/updates the systemd
# unit "akkoord" (data in /var/lib/akkoord) and restarts it. The reverse proxy and TLS are set up separately.
# For Nginx, keep client_max_body_size 32m in the location for
# /api/recordings/{id}/chunk only. The browser sends 16 MiB per PUT.
# A proxy 413 leaves the upload at 0% even while local analysis progresses.
# Reports whether ffmpeg is on the host (optional, for recordings; not installed by this script).
set -euo pipefail
cd "$(dirname "$0")/.."

roles=${DEPLOY_ROLES-app,machines}
mode=follow
if [[ ${1:-} == --plan ]]; then mode=preview; shift; fi
source deploy/env.sh

# A managed installation uses the same approval, target list and lock for a
# manual deployment. Do not silently drop a requested host or role override.
if [[ -n ${AKKOORD_UPDATE_HOME:-} ]]; then
  if [[ $# != 0 || $roles != app,machines ]]; then
    echo "Managed installation. Use the private target list and retry only unfinished targets." >&2
    exit 2
  fi
  if [[ $mode == preview ]]; then exec node deploy/update.mjs "$AKKOORD_UPDATE_HOME" plan; fi
  exec node deploy/update.mjs "$AKKOORD_UPDATE_HOME" run
fi

DEPLOY_HOST="${1:-${DEPLOY_HOST:-}}"
DEPLOY_DIR="${2:-$DEPLOY_DIR}"
GOARCH="${GOARCH:-amd64}"

if [[ -z "$DEPLOY_HOST" ]]; then
  echo "usage: $0 [user@]host [dir]   (or set DEPLOY_HOST / deploy/deploy.env)" >&2
  exit 2
fi

reject() { echo "deploy: $1" >&2; exit 2; }
(( $# <= 2 )) || reject 'unexpected argument'
if [[ ,$roles, == *,compute,* || ,$roles, == *,storage,* ]]; then
  reject 'the compute and storage roles are retired: both workers are machines now (make machine ADOPT=stems|storage, deploy/machine/README.md); use DEPLOY_ROLES=app,machines'
fi
[[ $roles =~ ^(app|machines)(,(app|machines))*$ ]] ||
  reject 'choose DEPLOY_ROLES=app,machines or one of them'
host='^([a-zA-Z0-9._][a-zA-Z0-9._-]*@)?([a-zA-Z0-9_][a-zA-Z0-9_.-]*|[0-9a-fA-F:]+|\[[0-9a-fA-F:]+\])$'
address='^([a-zA-Z0-9_.-]+|\[[0-9a-fA-F:.]+\])?:[0-9]{1,5}$'
url='^https?://([a-zA-Z0-9_.-]+|\[[0-9a-fA-F:.]+\])(:[0-9]{1,5})?/?$'
[[ $DEPLOY_HOST =~ $host ]] || reject 'invalid SSH target'
[[ $DEPLOY_DIR =~ ^/[a-zA-Z0-9_./+-]+$ && $DEPLOY_DIR/ != */../* && $DEPLOY_DIR/ != */./* && $DEPLOY_DIR != *//* ]] ||
  reject 'use an absolute deploy directory without spaces'
[[ $AKKOORD_ADDR =~ $address ]] || reject 'invalid listen address'
[[ -z ${AKKOORD_PUBLIC_URL:-} || $AKKOORD_PUBLIC_URL =~ $url ]] || reject 'expected a public HTTP(S) origin'
export DEPLOY_HOST DEPLOY_DIR GOARCH AKKOORD_ADDR AKKOORD_DATA AKKOORD_PUBLIC_URL AKKOORD_MACHINES_LISTEN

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

# Linked machines run the same release (no self-update): upgrade each host
# in MACHINE_HOSTS after the app. Each keeps its link, folders and duties.
hosts=${MACHINE_HOSTS:-}
if ! selected machines; then
  result machines 'skipped (not selected)'
elif [[ $app_ok != yes ]]; then
  result machines 'skipped (app failed, retry the full deployment once fixed)'
elif [[ -z ${hosts//[ ,]/} ]]; then
  result machines 'skipped (no MACHINE_HOSTS)'
else
  for h in ${hosts//,/ }; do
    [[ $h =~ $host ]] || { result machines "failed (invalid host in MACHINE_HOSTS)"; continue; }
    if [[ $mode == preview ]]; then a=plan; else a=upgrade; fi
    if env -u NAME -u CODE -u STORE -u CATALOGUE -u KINDS -u PURGE -u ADOPT ACTION=$a HOST="$h" deploy/machine.sh; then
      result machines "$h $a OK"
    else
      result machines "failed ($h: make machine HOST=$h ACTION=status)"
    fi
  done
fi
exit "$failed"

#!/usr/bin/env bash
# Install the Partijen runtime (Python environment and verified models) on
# the deployment host. Run "make stems" for status. The separator itself
# runs in a linked machine: make machine HOST=… ADOPT=stems
# (deploy/machine/README.md).
set -euo pipefail
cd "$(dirname "$0")/.."

usage_error() { echo "stems: $*" >&2; exit 2; }
# Never inherit the action, opt-in scope or purge confirmation from deploy.env.
action=${1:-${ACTION:-status}}
workspace=${STEMS_WORKSPACE:-}
confirm=${STEMS_CONFIRM:-}
devices=${STEMS_DEVICES:-}
# shellcheck source=deploy/env.sh
source deploy/env.sh

case "$action" in
  status|plan|install|update|rollback|cleanup|uninstall|purge) ;;
  enable|pause|resume|rotate|preview|follow)
    usage_error "ACTION=$action is retired: Partijen run on a linked machine; run make machine HOST=… ADOPT=stems, and pause or stop it in Beheer → Machines" ;;
  *) usage_error 'ACTION must be status, plan, install, update, rollback, cleanup, uninstall or purge' ;;
esac
(( $# <= 1 )) || usage_error 'expected at most one action'
if [[ $action == purge ]]; then
  [[ $confirm == purge ]] || usage_error 'purge requires STEMS_CONFIRM=purge'
elif [[ -n $confirm ]]; then
  usage_error 'STEMS_CONFIRM only applies to purge'
fi
[[ -z $workspace || $workspace == all || $workspace =~ ^[1-9][0-9]*$ ]] ||
  usage_error 'STEMS_WORKSPACE must be a positive numeric ID or all'
# Preserve the installed device selection during ordinary app deploys,
# rollback and resume. Read a saved default only for an explicit install.
if [[ $action == install ]]; then devices=${STEMS_DEVICES:-}; fi
if [[ -n $devices && $devices != cpu && $devices != cuda ]]; then
  [[ $devices =~ ^[0-9]{1,3}(,[0-9]{1,3}){0,31}$ ]] ||
    usage_error 'STEMS_DEVICES must be cpu, cuda or up to 32 GPU indices (e.g. 0,2)'
  IFS=, read -ra indices <<< "$devices"
  seen=()
  for index in "${indices[@]}"; do
    n=$((10#$index))
    [[ $index == "$n" && $n -le 255 && -z ${seen[$n]:-} ]] || usage_error 'GPU indices must be distinct and between 0 and 255'
    seen[n]=1
  done
fi

# SSH passes a command to the login shell. Restrict its inputs and quote every
# argument, including an absolute installation directory containing spaces.
: "${DEPLOY_HOST:?set DEPLOY_HOST or deploy/deploy.env}"
host_pattern='^([a-zA-Z0-9._][a-zA-Z0-9._-]*@)?([a-zA-Z0-9_][a-zA-Z0-9_.-]*|[0-9a-fA-F:]+|\[[0-9a-fA-F:]+\])$'
[[ $DEPLOY_HOST =~ $host_pattern ]] || usage_error 'invalid DEPLOY_HOST'
dir_pattern='^/[a-zA-Z0-9_./+ -]+$'
[[ $DEPLOY_DIR =~ $dir_pattern && $DEPLOY_DIR/ != */../* && $DEPLOY_DIR/ != */./* && $DEPLOY_DIR != *//* ]] ||
  usage_error 'DEPLOY_DIR must be an absolute installation directory'
addr_pattern='^([a-zA-Z0-9_.-]+|\[[0-9a-fA-F:.]+\])?:[0-9]{1,5}$'
if [[ ! $AKKOORD_ADDR =~ $addr_pattern ]] || (( 10#${AKKOORD_ADDR##*:} == 0 || 10#${AKKOORD_ADDR##*:} > 65535 )); then
  usage_error 'AKKOORD_ADDR must be a host and port'
fi

umask 077
out=$(mktemp -d)
trap 'rm -rf -- "$out"' EXIT
mkdir "$out/send"
cp deploy/stems/manage.py "$out/send/"
if [[ $action == install || $action == update ]]; then
  deploy/version.sh > "$out/send/VERSION"
  # The bundle's checked binary is the same akkoord binary the machine runs.
  echo "==> building akkoord for the Partijen bundle, linux/${GOARCH:-amd64} ($(cat "$out/send/VERSION"))"
  CGO_ENABLED=0 GOOS=linux GOARCH="${GOARCH:-amd64}" \
    go build -trimpath -buildvcs=false -ldflags "-s -w" -o "$out/send/akkoord-stems" ./cmd/akkoord
  cp tools/stems/{worker.py,separate.py,trial.py,weights.py,requirements.txt,requirements-cuda.txt} \
    deploy/stems/{listener.conf,akkoord-stems.service,cuda.conf} "$out/send/"
fi
# Finish the archive locally before opening SSH. No models, tokens, local
# configuration, or other checkout files are part of the transfer.
(cd "$out/send" && COPYFILE_DISABLE=1 tar --format=ustar -cf "$out/bundle.tar" .)
remote=$(cat <<'REMOTE'
set -eu
umask 077
stage=$(mktemp -d /tmp/akkoord-stems.XXXXXXXXXX)
trap 'rm -rf -- "$stage"' EXIT
trap 'exit 1' HUP INT TERM
cd "$stage"
tar -xf -
python3 -I manage.py
REMOTE
)
remote+=" '$action' --dir '$DEPLOY_DIR' --addr '$AKKOORD_ADDR'"
if [[ -n $workspace ]]; then remote+=" --workspace '$workspace'"; fi
if [[ -n $devices ]]; then remote+=" --devices '$devices'"; fi
if [[ -n $confirm ]]; then remote+=" --confirm '$confirm'"; fi
ssh -T -- "$DEPLOY_HOST" "$remote" < "$out/bundle.tar"

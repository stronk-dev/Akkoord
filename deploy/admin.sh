#!/usr/bin/env bash
# Run a server admin command on the deployed instance (DESIGN §6.4).
#
#   deploy/admin.sh claim                 a one-time code: type it signed in under Ik → Account → Beheerder worden
#   deploy/admin.sh list -q Anna          accounts with names and bands
#   deploy/admin.sh pause -what invites -message "Even dicht"
#   deploy/admin.sh help
#
# Uses DEPLOY_HOST, DEPLOY_DIR (env or deploy/deploy.env).
set -euo pipefail
cd "$(dirname "$0")/.."
source deploy/env.sh
: "${DEPLOY_HOST:?set DEPLOY_HOST or deploy/deploy.env}"
cmd="${1:-help}"; shift || true
args=""; for a in "$@"; do args+=" $(printf '%q' "$a")"; done
ssh "$DEPLOY_HOST" "runuser -u akkoord -- '$DEPLOY_DIR/akkoord' admin $(printf '%q' "$cmd") -data '$AKKOORD_DATA'$args"

#!/usr/bin/env bash
# Print an invite link from the deployed instance.
#
#   deploy/invite.sh                        invite to the only band
#   deploy/invite.sh -new-workspace "Naam"  create a band and invite to it
#   deploy/invite.sh -workspace-id 2
#
# Uses DEPLOY_HOST, DEPLOY_DIR and AKKOORD_PUBLIC_URL (env or deploy/deploy.env).
set -euo pipefail
cd "$(dirname "$0")/.."
source deploy/env.sh
: "${DEPLOY_HOST:?set DEPLOY_HOST or deploy/deploy.env}"
: "${AKKOORD_PUBLIC_URL:?set AKKOORD_PUBLIC_URL (public URL) or deploy/deploy.env}"
args=""; for a in "$@"; do args+=" $(printf '%q' "$a")"; done
ssh "$DEPLOY_HOST" "runuser -u akkoord -- '$DEPLOY_DIR/akkoord' invite -data '$AKKOORD_DATA' -base-url '$AKKOORD_PUBLIC_URL'$args"

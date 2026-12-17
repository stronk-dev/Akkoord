#!/usr/bin/env bash
# Manage the optional, separately hosted storage worker. No choices inferred on deploy.
set -euo pipefail
cd "$(dirname "$0")/.."
(( $# <= 1 )) || { echo 'Expected at most one storage action' >&2; exit 2; }
action=${1:-${ACTION:-status}}
private=${STORAGE_PRIVATE:-}
encryption=${STORAGE_ENCRYPTION:-}
source deploy/env.sh
export DEPLOY_HOST
exec python3 -IB deploy/storage/manage.py "$action" "$private" "$encryption"

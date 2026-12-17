#!/usr/bin/env bash
# Manage the optional, separately hosted storage worker. No choices inferred on deploy.
set -euo pipefail
cd "$(dirname "$0")/.."
(( $# <= 1 )) || { echo 'Expected at most one storage action' >&2; exit 2; }
action=${1:-${ACTION:-status}}
source deploy/env.sh
if [[ $action == plan || $action == setup ]]; then
  if [[ -n ${STORAGE_PRIVATE:-} || -n ${STORAGE_ENCRYPTION:-} ]]; then
    echo 'Remove STORAGE_PRIVATE and STORAGE_ENCRYPTION. Review the app policy in deploy/storage/README.md.' >&2
    exit 2
  fi
fi
export DEPLOY_HOST
exec python3 -IB deploy/storage/manage.py "$action"

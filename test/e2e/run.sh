#!/usr/bin/env bash
# The e2e runner (test/e2e/runner.mjs; see test/e2e/README.md):
#   test/e2e/run.sh                      all scripts, parallel lanes
#   test/e2e/run.sh --changed [BASE]     the scripts map.txt picks for the diff
#   test/e2e/run.sh --only songs,align   just these
#   test/e2e/run.sh --rerun-failed       rerun failures once alone (flaky report)
#   test/e2e/run.sh --clean              kill leftovers of dead runs
set -euo pipefail
cd "$(dirname "$0")/../.."
exec node test/e2e/runner.mjs "$@"

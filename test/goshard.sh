#!/usr/bin/env bash
# Run one Go package's tests as parallel processes, one top-level test per
# process, JOBS at a time (make test-go GO_SHARDS=N). Same tests, same
# binary, same flags as `go test`: the package is compiled once, its tests
# are listed with -test.list, and every listed test runs exactly once in a
# fresh process from the package directory, so no test can lean on another's
# leftovers and none may share state across processes. The run fails when a
# test fails, when a listed test reports no PASS or SKIP line of its own, or
# when passed plus skipped differs from the number listed.
#   test/goshard.sh ./internal/server 12 [20m]
set -euo pipefail
pkg=${1:?package, e.g. ./internal/server}
jobs=${2:?number of parallel processes}
timeout=${3:-20m}
[[ "$jobs" =~ ^[1-9][0-9]*$ ]] || { echo "goshard: JOBS must be a positive number" >&2; exit 2; }
root=$(pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/goshard.XXXXXX")
trap 'rm -rf "$work"' EXIT
# Interrupted: stop the test processes too, then clean up.
trap 'pkill -f "$work/pkg.test" 2>/dev/null; exit 130' INT TERM
mkdir "$work/log" "$work/rc"
start=$(date +%s)
go test -c -o "$work/pkg.test" "$pkg"
cd "$root/$pkg"
# Tests, examples and fuzz seeds run under go test; benchmarks do not.
"$work/pkg.test" -test.list '.*' | grep -E '^(Test|Example|Fuzz)' | LC_ALL=C sort >"$work/list" || :
total=$(wc -l <"$work/list" | tr -d ' ')
((total > 0)) || { echo "goshard: no tests listed in $pkg" >&2; exit 1; }
[[ -z "$(uniq -d "$work/list")" ]] || { echo "goshard: duplicate test names in $pkg" >&2; exit 1; }

run_one() {
  local name=$1 t0 rc=0
  t0=$(date +%s)
  "$GOSHARD_BIN" -test.run "^${name}\$" -test.v -test.paniconexit0 -test.count=1 \
    -test.timeout="$GOSHARD_TIMEOUT" >"$GOSHARD_WORK/log/$name" 2>&1 || rc=$?
  echo "$rc $(($(date +%s) - t0))" >"$GOSHARD_WORK/rc/$name"
}
export -f run_one
export GOSHARD_BIN="$work/pkg.test" GOSHARD_WORK="$work" GOSHARD_TIMEOUT="$timeout"
xargs -P "$jobs" -n 1 bash -c 'run_one "$1"' _ <"$work/list" &
wait $! || :

failed=() passed=0 skipped=0
while IFS= read -r name; do
  read -r rc secs <"$work/rc/$name" 2>/dev/null || rc=missing
  if [[ "$rc" != 0 ]] || grep -q '^testing: warning: no tests to run' "$work/log/$name"; then
    failed+=("$name")
  elif grep -q "^--- PASS: $name (" "$work/log/$name"; then
    passed=$((passed + 1))
    echo "$secs $name" >>"$work/times"
  elif grep -q "^--- SKIP: $name (" "$work/log/$name"; then
    # Opt-in tests (a real ffmpeg, the audit matrix) skip as under go test.
    skipped=$((skipped + 1))
  else
    failed+=("$name")
  fi
done <"$work/list"
for name in "${failed[@]+"${failed[@]}"}"; do
  rc=missing
  read -r rc _ <"$work/rc/$name" 2>/dev/null || :
  echo "--- goshard: $name failed (exit $rc); its output:"
  tail -n 150 "$work/log/$name" 2>/dev/null || echo "(no output)"
done
wall=$(($(date +%s) - start))
[[ -z "${GOSHARD_TIMES-}" ]] || sort -rn "$work/times" >"$GOSHARD_TIMES" 2>/dev/null || :
echo "goshard: $pkg slowest: $(sort -rn "$work/times" 2>/dev/null | head -5 | awk '{printf "%s %ss, ", $2, $1}')"
if ((${#failed[@]} || passed + skipped != total)); then
  echo "FAIL	$pkg	${wall}s	($passed passed, $skipped skipped of $total tests in $jobs processes; failed: ${failed[*]-none})"
  exit 1
fi
echo "ok  	$pkg	${wall}s	($passed passed, $skipped skipped of $total tests in $jobs processes)"

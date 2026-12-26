#!/usr/bin/env bash
# Send a clean commit, never a working directory or a .git folder.
set -euo pipefail

run_job() {
  test "$(id -u)" != 0
  test "$PWD" = /work/src
  test "$(stat -f -c %T /work)" = tmpfs
  umask 077
  export HOME=/work/home TMPDIR=/work/tmp GOMAXPROCS=2 GOFLAGS=-p=2
  # The full-suite slot is wide: give the Go phase its cores too, and run
  # ./internal/server (one package, 15 minutes serially) as parallel test
  # processes next to the other packages (make test-go GO_SHARDS).
  if (($4 > 2)); then export GOMAXPROCS=16 GOFLAGS=-p=8 GO_SHARDS=20; fi
  mkdir "$HOME" "$TMPDIR"
  for tool in go node make curl unzip sqlite3 ffmpeg ffprobe ip unshare; do
    command -v "$tool" >/dev/null || { echo "Missing $tool" >&2; exit 1; }
  done
  # Only fetch dependencies before isolating the test process and its children.
  export GOTELEMETRY=off GOPROXY=https://proxy.golang.org
  go version
  go mod download
  go mod verify
  if [[ "$3" == load ]]; then
    # The load test (test/load): its own server on a fresh database, loopback
    # only, inside the same caps. Arguments come comma-separated (checks).
    local args=()
    [[ -n "${5-}" ]] && IFS=, read -ra args <<<"$5"
    export CGO_ENABLED=0 GOPROXY=off
    unshare --user --map-current-user --net --keep-caps bash -ec 'ip link set lo up; exec go run ./test/load "$@"' bash "${args[@]}"
    return
  fi
  local chrome=159.0.8154.107
  curl -fsSL --retry 2 --max-time 120 \
    "https://storage.googleapis.com/chrome-for-testing-public/$chrome/linux64/chrome-linux64.zip" -o /work/chrome.zip
  echo '76051ef38b0273029d6593f9a6667e626dc7b7ae1651d036c62986782777bc6c  /work/chrome.zip' | sha256sum -c -
  unzip -q /work/chrome.zip -d /work
  export CHROME=/work/chrome-linux64/chrome
  "$CHROME" --version
  # Stay below Linux's ephemeral port range even across successive launches.
  export E2E_JOBS=$4 PORT=21600 CDP_PORT=22600 GOPROXY=off
  if [[ "$2" == 1 ]]; then
    mkdir /work/shots
    export E2E_SHOTS=/work/shots REVIEW_SHOTS=/work/shots REHEARSE_SHOTS=/work/shots CATCHUP_SHOTS=/work/shots
  fi
  local result=0
  unshare --user --map-current-user --net --keep-caps bash -ec '
    ip link set lo up
    # Chrome treats a loopback-only host as offline. Present a local carrier
    # without any peer, default route or connection to the host network.
    ip link add test0 type dummy
    ip addr add 192.0.2.1/32 dev test0
    ip link set test0 up
    if [[ "$2" == gallery ]]; then
      IFS=: read -r SHOT_VIEWS SHOT_DEVICE SHOT_THEME <<< "$1"
      if [[ "$SHOT_VIEWS" == all ]]; then unset SHOT_VIEWS; fi
      if [[ "$SHOT_DEVICE" == both ]]; then unset SHOT_DEVICE; fi
      if [[ "$SHOT_THEME" == both ]]; then unset SHOT_THEME; fi
      export SHOT_VIEWS SHOT_DEVICE SHOT_THEME SHOTS_OUT=/work/shots
      exec make screenshots VERSION=dev
    fi
    if [[ "$2" == verify ]]; then
      export CGO_ENABLED=0
      # vet runs beside the TypeScript and Go tests; its output follows them.
      make vet VERSION=dev >/work/vet.log 2>&1 & vet=$!
      make test-web VERSION=dev
      make test-go VERSION=dev
      wait $vet && vetok=1 || vetok=0
      cat /work/vet.log
      ((vetok))
    elif [[ -n "$3" ]]; then
      # Repair a failed Go check before a pending browser phase. Reuse
      # this same disposable workspace, dependency fetch and build cache.
      export CGO_ENABLED=0
      go test -v -run "^(${3//,/|})$" ./internal/server ./internal/store
    fi
    exec make e2e VERSION=dev ARGS="${1:+--only $1}"
  ' bash "$1" "$3" "${5-}" || result=$?
  # Even without a gallery, keep the small reach reports and any failure
  # screenshots (including failures that passed on the automatic retry).
  if [[ -d bin/e2e/last/reach ]]; then
    mkdir -p /work/shots
    cp -R bin/e2e/last/reach/. /work/shots/
  fi
  if ((result)); then
    mkdir -p /work/shots
    if [[ -d /work/shots ]]; then
      # The reach logs, and the log of every script with a failed check, so a
      # failure can be read without a second run.
      for log in bin/e2e/last/*.log; do
        if [[ -f "$log" ]] && { [[ "$log" == */reach-*.log ]] || grep -qE '^(FAIL|Error:|TypeError:|ReferenceError:)' "$log"; }; then cp "$log" /work/shots/; fi
      done
    fi
    grep -hE '^(FAIL|Error:|TypeError:|ReferenceError:|panic:)' bin/e2e/last/*.log 2>/dev/null | cut -c1-240 | head -40 || :
  fi
  df -h /work
  return "$result"
}

# Runs on the test host, in the same SSH command that starts the unit: take
# the first slot of "$1" (space-separated: 1 2 3, or full) whose lock is free
# and whose unit is not loaded, then become systemd-run for it. The lock is a
# flock on fd 9, which systemd-run inherits, so it lasts exactly as long as
# the run: the kernel drops it when systemd-run exits for any reason
# (success, failure, systemctl stop, SIGKILL, a lost connection), and a lock
# file never goes stale. A unit that outlived its holder (a lost connection
# leaves the unit running) is still loaded, so its slot stays skipped. Prints
# "akkoord-e2e-slot N" before the run's own output, or "akkoord-e2e-busy" and
# exits 75 when every slot is taken.
claim_slot() {
  local dir=${AKKOORD_E2E_LOCKDIR:-/run/lock} i
  [[ -d "$dir" && -w "$dir" ]] || dir=/tmp
  for i in $1; do
    { exec 9>>"$dir/akkoord-e2e-$i.lock"; } 2>/dev/null || continue
    if flock -n 9; then
      # A failed unit kept by an older run would block the name.
      systemctl reset-failed "akkoord-e2e-$i" 2>/dev/null || :
      if [[ "$(systemctl show -p LoadState --value "akkoord-e2e-$i" 2>/dev/null)" == not-found ]]; then
        echo "akkoord-e2e-slot $i"
        shift
        exec systemd-run --unit="akkoord-e2e-$i" "$@"
      fi
    fi
    exec 9>&-
  done
  echo akkoord-e2e-busy
  exit 75
}
claim_src="$(declare -f claim_slot); claim_slot \"\$@\""
# The audit crawler's settings (audit-crawl.mjs) travel to the job as one
# base64 token of NAME=value lines, "-" when there are none. Only the names
# below pass; an unset or empty one is left out, so the crawler's default
# holds. The job exports each line without evaluating it.
AUDIT_VARS='AUDIT_ROWS AUDIT_ROLES AUDIT_SURFACES AUDIT_SHARD AUDIT_LIMIT AUDIT_ACTIONS AUDIT_DISCOVER AUDIT_CONC AUDIT_DEADLINE AUDIT_SHOTS AUDIT_DESTRUCTIVE'
audit_env() {
  local name val out=''
  for name in $AUDIT_VARS; do
    val=${!name-}
    [[ -n "$val" ]] || continue
    [[ "$val" != *[[:cntrl:]]* ]] || { echo "$name holds a control character" >&2; return 2; }
    out+="$name=$val"$'\n'
  done
  if [[ -z "$out" ]]; then echo -; else printf '%s' "$out" | base64 | tr -d '\n'; echo; fi
}
load_audit_env() {
  [[ "$1" == - ]] && return 0
  [[ "$1" =~ ^[A-Za-z0-9+/=]+$ ]] || { echo 'Invalid audit settings' >&2; return 2; }
  local line
  while IFS= read -r line; do
    [[ " $AUDIT_VARS " == *" ${line%%=*} "* ]] || { echo "Not an audit setting: ${line%%=*}" >&2; return 2; }
    export "$line"
  done < <(printf '%s' "$1" | base64 -d)
}
# Both halves, for test/e2e/remote_test.go.
if [[ ${1-} == --audit-env ]]; then
  if [[ -n "${2-}" ]]; then load_audit_env "$2" && env | grep '^AUDIT_' | sort; else audit_env; fi
  exit
fi
# The claim as the host runs it, for test/e2e/remote_test.go.
if [[ ${1-} == --claim ]]; then
  exec bash -c "$claim_src" bash "${@:2}"
fi

if [[ ${1-} == --job ]]; then
  # A failed reach run still returns its evidence. Keep errexit active
  # inside the job, including setup and network isolation.
  set +e
  (set -e; load_audit_env "$6"; run_job "$2" "$3" "$4" "$5" "${7-}") >&2
  rc=$?
  set -e
  if ((rc)); then
    if [[ -d /work/shots && "$4" != gallery ]]; then
      echo akkoord-e2e-failed
      tar -C /work/shots -czf - .
    fi
    exit "$rc"
  fi
  echo akkoord-e2e-passed
  if [[ -d /work/shots ]]; then
    tar -C /work/shots -czf - .
  fi
  exit
fi

cd "$(dirname "$0")/../.."
# REMOTE, else E2E_REMOTE from the gitignored deploy/deploy.env of the main
# checkout (so worktrees share it).
pool=${REMOTE-}
if [[ -z "$pool" ]]; then
  envf="$(git rev-parse --path-format=absolute --git-common-dir)/../deploy/deploy.env"
  [[ -f "$envf" ]] && pool=$(sed -n 's/^E2E_REMOTE=//p' "$envf" | tail -1 | tr -d "\"' ")
fi
# The whole suite runs on one wide slot (E2E_REMOTE_FULL, or REMOTE_FULL) when
# one is configured; selections and screenshot sets use the small slots.
full=${REMOTE_FULL-}
if [[ -z "$full" && -z "${REMOTE-}" ]]; then
  [[ -f "${envf-}" ]] && full=$(sed -n 's/^E2E_REMOTE_FULL=//p' "$envf" | tail -1 | tr -d "\"' ")
fi
[[ -z "$full" || "$full" =~ ^[a-zA-Z0-9_][a-zA-Z0-9_.@-]*$ ]] || { echo 'Invalid E2E_REMOTE_FULL' >&2; exit 2; }
[[ -n "$pool" || -n "$full" ]] || { echo 'Set REMOTE (or E2E_REMOTE in deploy/deploy.env) to a host or a list such as hostA:8,hostB:1' >&2; exit 2; }
only=${ONLY-}
shots=${REMOTE_SHOTS:-0}
mode=${1:-browser}
checks=${REMOTE_GO_TESTS-}
if [[ "$mode" == load ]]; then
  # make load-remote LOAD=-bands,100,-devices,4 (commas between arguments)
  checks=${LOAD-}
  [[ "$checks" =~ ^[-a-zA-Z0-9=.,]*$ && -z "$only" ]] || { echo 'LOAD takes comma-separated test/load arguments; ONLY does not apply' >&2; exit 2; }
elif [[ -n "$checks" ]] && [[ "$mode" != browser || ! "$checks" =~ ^Test[A-Za-z0-9_]+(,Test[A-Za-z0-9_]+)*$ ]]; then
  echo 'REMOTE_GO_TESTS takes comma-separated server/store Go test names with e2e-remote' >&2
  exit 2
fi
if [[ "$mode" == verify && -n "$only" ]]; then
  echo 'verify-remote requires the full suite. Use e2e-remote for a selection.' >&2
  exit 2
fi
[[ "$mode" == verify || "$mode" == browser || "$mode" == gallery || "$mode" == load ]] || exit 2
[[ "$pool" =~ ^[a-zA-Z0-9_][a-zA-Z0-9_.@-]*(:[1-9])?(,[a-zA-Z0-9_][a-zA-Z0-9_.@-]*(:[1-9])?)*$ && "$only" =~ ^(([a-zA-Z0-9_]+|reach:[a-zA-Z0-9_-]+)(,([a-zA-Z0-9_]+|reach:[a-zA-Z0-9_-]+))*)?$ && "$shots" =~ ^[01]$ ]] ||
  { echo 'Invalid REMOTE, ONLY or REMOTE_SHOTS' >&2; exit 2; }
if [[ "$mode" == gallery ]]; then
  [[ -z "$only" ]] || { echo "Use SHOT_VIEWS instead of ONLY for screenshots" >&2; exit 2; }
  only=$(node test/e2e/gallery.mjs selection)
  [[ "$only" =~ ^[a-z,]+:(desktop|phone|both):(light|dark|both)$ ]] || exit 2
  shots=1
fi
git diff --quiet HEAD -- || { echo 'Commit tracked changes before testing HEAD remotely.' >&2; exit 2; }
audit=$(audit_env) || exit 2
commit=$(git rev-parse --verify HEAD)
# There is no .git in the archive. Send only validated journey IDs.
if [[ "$only" == reach:changed ]]; then
  ids=$(node test/e2e/runner.mjs --only reach:changed --changed "${REACH_BASE:-master}" --list)
  [[ -n "$ids" ]] || { echo 'No changed journeys.'; exit 0; }
  only=$(printf '%s\n' "$ids" | sed 's/^/reach:/' | paste -sd, -)
  [[ "$only" =~ ^reach:[a-zA-Z0-9_-]+(,reach:[a-zA-Z0-9_-]+)*$ ]] || exit 2
fi
# The privileged side only starts a bounded transient unit. Extraction and
# the whole repository run under a temporary uid. REMOTE is a pool of hosts,
# each with a number of slots (host:N, default REMOTE_SLOTS or 3): units
# akkoord-e2e-1..N, each with its own CPU, memory and time caps and its own
# network namespace. The run takes the first free slot in pool order and waits
# up to 40 minutes when all are busy. The claim is atomic on the host
# (claim_slot): probing and starting happen in one SSH command under the
# slot's lock, so parallel runs never pick the same slot.
defslots=${REMOTE_SLOTS:-3}
[[ "$defslots" =~ ^[1-9]$ ]] || { echo 'REMOTE_SLOTS must be 1 to 9' >&2; exit 2; }
host='' slots=''
wide=0
# The load test takes a small slot with two lanes, never the wide one.
# Reproduce timing-sensitive journeys under the full slot's CPU limits.
[[ -n "$full" && ( -z "$only" || "${REMOTE_WIDE:-0}" == 1 ) && "$mode" != gallery && "$mode" != load ]] && wide=1
[[ "$mode" != load || -n "$pool" ]] || { echo 'make load-remote needs a small slot: set REMOTE or E2E_REMOTE' >&2; exit 2; }
# INTEGRATOR=1: an integrator's selection (ONLY, or e2e-remote) takes the
# wide slot when it is free and otherwise the first free small slot, so
# reruns between full runs do not queue behind builders. Builders leave it
# unset and keep to the small slots.
integrator=0
if [[ "${INTEGRATOR:-0}" == 1 ]]; then
  [[ "$mode" == browser || "$mode" == verify ]] || { echo 'INTEGRATOR=1 applies to e2e-remote and verify-remote' >&2; exit 2; }
  [[ -n "$full" ]] || { echo 'INTEGRATOR=1 needs a wide slot: set REMOTE_FULL or E2E_REMOTE_FULL' >&2; exit 2; }
  ((wide)) || integrator=1
fi

# The unit for a wide (1) or small (0) slot: its caps and the job's lanes.
set_unit() {
  local limits=(MemoryMax=6G CPUQuota=300% TasksMax=1400) tmpfs=4G lanes=2
  # 2.5 CPUs per lane: at 16 lanes on 32 CPUs the quota stayed saturated and the
  # failures of a full run came at those moments (Q32, cpuload.mjs).
  (($1)) && { limits=(MemoryMax=32G CPUQuota=3200% TasksMax=8000) tmpfs=16G lanes=12; }
  unit=(--quiet --collect --wait --pipe
    -p DynamicUser=yes -p "TemporaryFileSystem=/work:size=$tmpfs,mode=1777"
    -p PrivateTmp=disconnected -p ProtectSystem=strict -p ProtectHome=tmpfs
    -p PrivateDevices=yes -p NoNewPrivileges=yes -p LimitCORE=0
    -p 'InaccessiblePaths=-/var/lib/akkoord -/var/www/akkoord -/etc/akkoord -/run/docker.sock -/run/user -/run/dbus -/run/systemd/private'
    -p "${limits[0]}" -p "${limits[1]}" -p "${limits[2]}" -p MemorySwapMax=0 -p Nice=12
    -p RuntimeMaxSec=5400 -p KillMode=control-group
    /bin/bash -ec "umask 077; mkdir /work/src; cd /work/src; tar -xzf -; exec bash test/e2e/remote.sh --job \"$only\" $shots $mode $lanes $audit $checks")
}
# The claim script travels base64-encoded so any login shell passes it intact.
claim64=$(printf '%s' "$claim_src" | base64 | tr -d '\n')
remote() {
  ssh -T -o BatchMode=yes -o ConnectTimeout=10 "$host" \
    "bash -c \"\$(echo $claim64 | base64 -d)\" bash $(printf '%q ' "$slots" "${unit[@]}")"
}
state=$(mktemp -d)
trap 'rm -rf "$state"' EXIT
# The first line says which slot the host claimed (or that all were busy). A
# manual systemctl stop can make systemd-run exit zero, so then require a
# receipt written by the job itself after make has succeeded.
checked() {
  local line
  IFS= read -r line || line=
  if [[ "$line" == akkoord-e2e-busy ]]; then
    : >"$state/busy"
    return 75
  fi
  [[ "$line" =~ ^akkoord-e2e-slot\ (full|[1-9])$ ]] || return 1
  echo "${BASH_REMATCH[1]}" >"$state/slot"
  echo "Testing $commit on $host, slot ${BASH_REMATCH[1]}" >&2
  IFS= read -r line || line=
  if [[ "$line" == akkoord-e2e-failed ]]; then
    cat
    return 1
  fi
  if [[ "$line" != akkoord-e2e-passed ]]; then
    echo 'Remote suite did not confirm success.' >&2
    return 1
  fi
  cat
}
# One attempt on $host: claim a slot among $slots and run there. Output goes
# to $state/out when it is an archive, so a busy host leaves nothing behind.
attempt() {
  rm -f "$state/busy" "$state/slot" "$state/out"
  git archive --format=tar.gz "$commit" | remote | checked >"$state/out"
}
result=
for t in $(seq 80); do
  targets=()
  if ((wide || integrator)); then
    targets=("$full|full|1")
  fi
  if ((!wide)) && [[ -n "$pool" ]]; then
    IFS=, read -ra hosts <<<"$pool"
    for entry in "${hosts[@]}"; do
      n=$defslots
      [[ "$entry" == *:* ]] && n=${entry##*:}
      targets+=("${entry%%:*}|$(seq -s ' ' 1 "$n")|0")
    done
  fi
  answered=0
  for target in "${targets[@]}"; do
    host=${target%%|*} slots=${target#*|} slots=${slots%|*}
    set_unit "${target##*|}"
    if attempt; then result=0; break 2; else st=$?; fi
    # Claimed and ran: report its failure. Busy or unreachable: try the next.
    [[ -s "$state/slot" ]] && { result=$st; break 2; }
    [[ -e "$state/busy" ]] && answered=1
  done
  # A runner that does not answer SSH on the first round fails at once (exit
  # 75) instead of waiting; make release relies on that.
  if ((t == 1 && !answered)); then
    if ((wide)); then echo "The test runner $full does not answer over SSH." >&2
    else echo "No test runner in $pool answers over SSH." >&2; fi
    exit 75
  fi
  if [[ $t == 1 ]]; then
    if ((wide)); then echo "The full-suite slot on $full is busy; waiting for it." >&2
    elif ((integrator)); then echo "The wide slot on $full and all test slots in ${pool:-(none)} are busy; waiting for one." >&2
    else echo "All test slots in $pool are busy; waiting for one." >&2; fi
  fi
  sleep 30
done
[[ -n "$result" ]] || { echo "No free test slot in ${pool:-$full} after 40 minutes." >&2; exit 75; }
if ((result != 0)); then
  if [[ -s "$state/out" ]] && gzip -t "$state/out"; then
    mkdir -p bin
    failed=$(mktemp bin/remote-failure.XXXXXXXX)
    mv "$state/out" "$failed"
    echo "Failure evidence in $failed (tar.gz)"
  fi
  exit "$result"
fi
if [[ "$shots" == 1 || -s "$state/out" ]]; then
  if [[ "$mode" == gallery ]]; then
    mkdir "$state/shots"
    tar -xzf "$state/out" -C "$state/shots"
    [[ "$(git rev-parse HEAD)" == "$commit" ]] && git diff --quiet HEAD -- docs/img ||
      { echo "Checkout or gallery changed during capture. No images installed." >&2; exit 1; }
    node test/e2e/gallery.mjs install "$state/shots"
    exit
  fi
  mkdir -p bin
  dest=$(mktemp bin/remote-shots.XXXXXXXX)
  mv "$state/out" "$dest"
  gzip -t "$dest"
  echo "Screenshots in $dest (tar.gz)"
fi

#!/usr/bin/env bash
# Send a clean commit, never a working directory or a .git folder.
set -euo pipefail

run_job() {
  test "$(id -u)" != 0
  test "$PWD" = /work/src
  test "$(stat -f -c %T /work)" = tmpfs
  umask 077
  export HOME=/work/home TMPDIR=/work/tmp GOMAXPROCS=2 GOFLAGS=-p=2
  # The full-suite slot is wide: give the Go phase its cores too.
  if (($4 > 2)); then export GOMAXPROCS=16 GOFLAGS=-p=8; fi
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
      make test-web VERSION=dev
      make vet VERSION=dev
      make test-go VERSION=dev
    elif [[ -n "$3" ]]; then
      # Repair a failed Go check before a pending browser phase. Reuse
      # this same disposable workspace, dependency fetch and build cache.
      export CGO_ENABLED=0
      go test -v -run "^(${3//,/|})$" ./internal/server ./internal/store
    fi
    exec make e2e VERSION=dev ARGS="${1:+--only $1}"
  ' bash "$1" "$3" "${5-}" || result=$?
  if ((result)); then
    grep -hE '^(FAIL|Error:|TypeError:|ReferenceError:|panic:)' bin/e2e/last/*.log 2>/dev/null | cut -c1-240 | head -40 || :
  fi
  df -h /work
  return "$result"
}

if [[ ${1-} == --job ]]; then
  run_job "$2" "$3" "$4" "$5" "${6-}" >&2
  echo akkoord-e2e-passed
  if [[ "$3" == 1 ]]; then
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
[[ "$pool" =~ ^[a-zA-Z0-9_][a-zA-Z0-9_.@-]*(:[1-9])?(,[a-zA-Z0-9_][a-zA-Z0-9_.@-]*(:[1-9])?)*$ && "$only" =~ ^[a-zA-Z0-9_,]*$ && "$shots" =~ ^[01]$ ]] ||
  { echo 'Invalid REMOTE, ONLY or REMOTE_SHOTS' >&2; exit 2; }
if [[ "$mode" == gallery ]]; then
  [[ -z "$only" ]] || { echo "Use SHOT_VIEWS instead of ONLY for screenshots" >&2; exit 2; }
  only=$(node test/e2e/gallery.mjs selection)
  [[ "$only" =~ ^[a-z,]+:(desktop|phone|both):(light|dark|both)$ ]] || exit 2
  shots=1
fi
git diff --quiet HEAD -- || { echo 'Commit tracked changes before testing HEAD remotely.' >&2; exit 2; }
commit=$(git rev-parse --verify HEAD)
# The privileged side only starts a bounded transient unit. Extraction and
# the whole repository run under a temporary uid. REMOTE is a pool of hosts,
# each with a number of slots (host:N, default REMOTE_SLOTS or 3): units
# akkoord-e2e-1..N, each with its own CPU, memory and time caps and its own
# network namespace. The run takes the first free slot in pool order and waits
# up to 40 minutes when all are busy.
defslots=${REMOTE_SLOTS:-3}
[[ "$defslots" =~ ^[1-9]$ ]] || { echo 'REMOTE_SLOTS must be 1 to 9' >&2; exit 2; }
host= slot= lanes=2
wide=0
# The load test takes a small slot with two lanes, never the wide one.
[[ -n "$full" && -z "$only" && "$mode" != gallery && "$mode" != load ]] && wide=1
[[ "$mode" != load || -n "$pool" ]] || { echo 'make load-remote needs a small slot: set REMOTE or E2E_REMOTE' >&2; exit 2; }
# A runner that does not answer SSH on the first round fails at once (exit
# 75) instead of waiting; make release relies on that.
for t in $(seq 80); do
  if ((wide)); then
    rc=0
    ssh -T -o BatchMode=yes -o ConnectTimeout=10 "$full" "! systemctl is-active -q akkoord-e2e-full" </dev/null 2>/dev/null || rc=$?
    ((rc == 0)) && { host=$full slot=full lanes=16; break; }
    ((rc == 255 && t == 1)) && { echo "The test runner $full does not answer over SSH." >&2; exit 75; }
    [[ $t == 1 ]] && echo "The full-suite slot on $full is busy; waiting for it." >&2
    sleep 30; continue
  fi
  IFS=, read -ra hosts <<<"$pool"
  answered=0
  for entry in "${hosts[@]}"; do
    h=${entry%%:*} n=$defslots
    [[ "$entry" == *:* ]] && n=${entry##*:}
    free=$(ssh -T -o BatchMode=yes -o ConnectTimeout=10 "$h" \
      "for i in \$(seq $n); do systemctl is-active -q akkoord-e2e-\$i || { echo \$i; break; }; done" </dev/null 2>/dev/null) || continue
    answered=1
    [[ "$free" =~ ^[1-9]$ ]] && { host=$h slot=$free; break 2; }
  done
  ((answered || t > 1)) || { echo "No test runner in $pool answers over SSH." >&2; exit 75; }
  [[ $t == 1 ]] && echo "All test slots in $pool are busy; waiting for one." >&2
  sleep 30
done
[[ -n "$host" ]] || { echo "No free test slot in $pool after 40 minutes." >&2; exit 75; }
echo "Testing $commit on $host, slot $slot" >&2

limits='MemoryMax=6G -p CPUQuota=300% -p TasksMax=1400' tmpfs=4G
[[ $slot == full ]] && limits='MemoryMax=32G -p CPUQuota=3200% -p TasksMax=8000' tmpfs=16G
remote() {
  ssh -T -o BatchMode=yes -o ConnectTimeout=10 "$host" \
    "systemd-run --quiet --collect --wait --pipe --unit=akkoord-e2e-$slot \
    -p DynamicUser=yes -p TemporaryFileSystem=/work:size=$tmpfs,mode=1777 \
    -p PrivateTmp=disconnected -p ProtectSystem=strict -p ProtectHome=tmpfs \
    -p PrivateDevices=yes -p NoNewPrivileges=yes -p LimitCORE=0 \
    -p 'InaccessiblePaths=-/var/lib/akkoord -/var/www/akkoord -/etc/akkoord -/run/docker.sock -/run/user -/run/dbus -/run/systemd/private' \
    -p $limits -p MemorySwapMax=0 -p Nice=12 \
    -p RuntimeMaxSec=5400 -p KillMode=control-group \
    /bin/bash -ec 'umask 077; mkdir /work/src; cd /work/src; tar -xzf -; exec bash test/e2e/remote.sh --job \"$only\" $shots $mode $lanes $checks'"
}
# A manual systemctl stop can make systemd-run exit zero. Require a receipt
# written by the job itself after make has succeeded, even without screenshots.
checked() {
  local line
  if ! IFS= read -r line || [[ "$line" != akkoord-e2e-passed ]]; then
    echo 'Remote suite did not confirm success.' >&2
    return 1
  fi
  cat
}
if [[ "$shots" == 1 ]]; then
  if [[ "$mode" == gallery ]]; then
    tmp=$(mktemp -d)
    trap 'rm -rf "$tmp"' EXIT
    git archive --format=tar.gz "$commit" | remote | checked | tar -xzf - -C "$tmp"
    [[ "$(git rev-parse HEAD)" == "$commit" ]] && git diff --quiet HEAD -- docs/img ||
      { echo "Checkout or gallery changed during capture. No images installed." >&2; exit 1; }
    node test/e2e/gallery.mjs install "$tmp"
    exit
  fi
  mkdir -p bin
  dest=$(mktemp bin/remote-shots.XXXXXXXX)
  git archive --format=tar.gz "$commit" | remote | checked >"$dest"
  gzip -t "$dest"
  echo "Screenshots in $dest (tar.gz)"
else
  git archive --format=tar.gz "$commit" | remote | checked
fi

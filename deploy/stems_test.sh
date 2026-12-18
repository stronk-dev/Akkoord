#!/usr/bin/env bash
# Exercise the real tar, login shell, and Linux build against a fake SSH host
# and a stand-in manager. Never read a developer's deployment settings.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
mkdir -p "$tmp/bin" "$tmp/deploy/stems"
cp Makefile "$tmp"
cp deploy/{env.sh,version.sh,stems.sh} "$tmp/deploy"
cp deploy/stems/{*.conf,*.service} "$tmp/deploy/stems"
ln -s "$PWD"/{go.mod,go.sum,cmd,internal,tools} "$tmp/"
cd "$tmp"
unset ACTION STEMS_CONFIRM STEMS_DEVICES STEMS_WORKSPACE DEPLOY_HOST DEPLOY_DIR AKKOORD_ADDR GOARCH
export PATH="$tmp/bin:$PATH" STEMS_TEST_DIR="$tmp" GOPROXY=off
cat >deploy/deploy.env <<'ENV'
DEPLOY_HOST=test-target
DEPLOY_DIR=/srv/app
AKKOORD_ADDR=127.0.0.1:8080
ACTION=purge
STEMS_CONFIRM=purge
STEMS_WORKSPACE=all
ENV
cat >bin/ssh <<'SSH'
#!/bin/sh
set -eu
echo "$3" > "$STEMS_TEST_DIR/host"
test "$#" = 4 && test "$1" = -T && test "$2" = -- || exit 3
exec /bin/sh -c "$4"
SSH
chmod +x bin/ssh

cat >deploy/stems/manage.py <<'PY'
import os, sys
from pathlib import Path
assert sys.flags.isolated and Path.cwd().stat().st_mode & 0o077 == 0
files = {"manage.py"}
if sys.argv[1] in ("install", "update", "preview", "follow"):
    files.update("""akkoord-stems worker.py separate.py trial.py weights.py requirements.txt
        requirements-cuda.txt listener.conf akkoord-stems.service cuda.conf VERSION""".split())
    assert Path("VERSION").read_text().strip()
    assert "IPAddressAllow=127.0.0.1/32" in Path("listener.conf").read_text().splitlines()
    with open("akkoord-stems", "rb") as binary:
        assert binary.read(4) == b"\x7fELF"
assert set(os.listdir()) == files
root = Path(os.environ["STEMS_TEST_DIR"])
(root / "stage").write_text(str(Path.cwd()))
with (root / "actions").open("a") as log:
    print(sys.argv[1], file=log)
(root / "args").write_text("|".join(sys.argv[1:]))
if os.environ.get("TEST_FAIL"):
    sys.exit(7)
PY

check_run() {
  local expected=$1
  shift
  : > args
  "$@"
  [[ $(cat args) == "$expected" && ! -e $(cat stage) ]] || {
    echo "Expected $expected, got $(cat args), stage $(cat stage)" >&2
    exit 1
  }
}
reject() {
  : > host
  if env "$@" deploy/stems.sh 2>/dev/null || [[ -s host ]]; then
    echo "Expected validation to fail before SSH" >&2
    exit 1
  fi
}
base='--dir|/srv/app|--addr|127.0.0.1:8080'
check_run "status|$base" make -s stems
[[ $(cat host) == test-target ]]
check_run "plan|$base|--workspace|12" make -s stems ACTION=plan STEMS_WORKSPACE=12
check_run "enable|$base|--workspace|all|--devices|0,2" make -s stems ACTION=enable STEMS_WORKSPACE=all STEMS_DEVICES=0,2
check_run "purge|$base|--confirm|purge" make -s stems ACTION=purge STEMS_CONFIRM=purge
for action in pause resume rotate cleanup uninstall; do
  check_run "$action|$base" deploy/stems.sh "$action"
done
reject ACTION=purge
reject ACTION='status;exit 0'
reject STEMS_WORKSPACE=0
reject STEMS_WORKSPACE='1; exit'
reject STEMS_DEVICES=256
reject STEMS_DEVICES=2,2
reject STEMS_DEVICES=0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32
reject DEPLOY_DIR="/opt/bad'path"
reject DEPLOY_DIR=/opt/../etc
reject DEPLOY_HOST=-V
reject AKKOORD_ADDR=localhost:65536
if TEST_FAIL=1 deploy/stems.sh; then exit 1; else [[ $? == 7 && ! -e $(cat stage) ]]; fi

echo STEMS_DEVICES=cpu >> deploy/deploy.env
check_run "install|$base|--devices|cpu" make -s stems ACTION=install
check_run "status|$base" make -s stems
check_run "plan|$base|--devices|cuda" make -s stems ACTION=plan STEMS_DEVICES=cuda
check_run "update|$base" deploy/stems.sh update
check_run "preview|$base" deploy/stems.sh preview
check_run "follow|$base" deploy/stems.sh follow
check_run "rollback|$base" deploy/stems.sh rollback
check_run 'update|--dir|/srv/next app|--addr|[::1]:9090' env DEPLOY_HOST=user@test-override \
  DEPLOY_DIR='/srv/next app' AKKOORD_ADDR='[::1]:9090' deploy/stems.sh update
[[ $(cat host) == user@test-override ]]
: > actions
check_run "enable|$base|--workspace|all|--devices|cuda" make -s stems-setup STEMS_DEVICES=cuda
[[ $(paste -sd, actions) == plan,install,enable ]]
: > actions
check_run "enable|$base|--workspace|12|--devices|cpu" make -s stems-setup STEMS_DEVICES=cpu STEMS_WORKSPACE=12
[[ $(paste -sd, actions) == plan,install,enable ]]
echo 'Partijen launcher checks passed'

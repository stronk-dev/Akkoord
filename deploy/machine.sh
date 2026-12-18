#!/usr/bin/env bash
# Add a machine to the Akkoord app, from the operator's laptop (DESIGN §9,
# TOPOLOGY §11). The machine runs the same release in machine mode and dials
# the app's private machine listener (AKKOORD_MACHINES_LISTEN) over mutual TLS.
#
#   make machine HOST=user@kelder NAME=kelder [STORE=/srv/akkoord] [CATALOGUE=/srv/catalogus] [KINDS=peaks,proxy]
#   make machine HOST=user@kelder CODE=AKM1-…          a code from Beheer → Machines → Machine toevoegen
#   make machine HOST=user@kelder ACTION=upgrade       new binary, same link
#   make machine HOST=user@kelder ACTION=status
#   make machine HOST=user@kelder ACTION=uninstall [PURGE=yes]   keeps its folders and state unless PURGE=yes
#
# Without CODE, it asks the app host (DEPLOY_HOST) for a single-use code by
# running the installed app binary by its known path ($DEPLOY_DIR/akkoord
# admin machine code), never an `akkoord` on PATH. The code travels over SSH
# stdin into /etc/akkoord-machine/join and is never printed. The binary is
# built here and installed at /opt/akkoord-machine/akkoord. HOST may be the
# app host itself; the listener is then on loopback.
set -euo pipefail
cd "$(dirname "$0")/.."

usage_error() { echo "machine: $*" >&2; exit 2; }
# Never inherit per-machine choices from deploy.env.
action=${ACTION:-install}
host=${HOST:-}
name=${NAME:-}
code=${CODE:-}
store=${STORE:-}
catalogue=${CATALOGUE:-}
kinds=${KINDS:-}
purge=${PURGE:-}
# shellcheck source=deploy/env.sh
source deploy/env.sh
GOARCH="${GOARCH:-amd64}"

case "$action" in install|upgrade|status|uninstall) ;; *) usage_error 'ACTION must be install, upgrade, status or uninstall' ;; esac
host_pattern='^([a-zA-Z0-9._][a-zA-Z0-9._-]*@)?([a-zA-Z0-9_][a-zA-Z0-9_.-]*|[0-9a-fA-F:]+|\[[0-9a-fA-F:]+\])$'
[[ $host =~ $host_pattern ]] || usage_error 'set HOST=[user@]host for the machine'
dir_pattern='^/[a-zA-Z0-9_./-]+$'
for d in "$store" "$catalogue"; do
  [[ -z $d || ( $d =~ $dir_pattern && $d/ != */../* && $d/ != */./* ) ]] || usage_error 'STORE and CATALOGUE must be absolute folders without spaces'
done
[[ -z $kinds || $kinds =~ ^[a-z-]+(,[a-z-]+)*$ ]] || usage_error 'KINDS is a comma-separated list such as peaks,proxy'
[[ -z $code || $code =~ ^AKM1-[A-Za-z2-7-]+$ ]] || usage_error 'CODE must be an AKM1-… join code'
if [[ -z $name ]]; then name=${host#*@}; name=${name%%.*}; fi
[[ $name =~ ^[a-zA-Z0-9][a-zA-Z0-9._-]{0,39}$ ]] || usage_error 'NAME must be 1–40 letters, digits, dots, dashes or underscores'

case "$action" in
  status)
    ssh "$host" "systemctl status --no-pager akkoord-machine | head -n 12; journalctl -u akkoord-machine -n 15 --no-pager"
    exit 0 ;;
  uninstall)
    ssh "$host" "set -e
      systemctl disable --now akkoord-machine 2>/dev/null || true
      rm -f /etc/systemd/system/akkoord-machine.service
      systemctl daemon-reload
      rm -rf /opt/akkoord-machine
      if [ '$purge' = yes ]; then rm -rf /var/lib/akkoord-machine /etc/akkoord-machine; echo 'state removed'; fi"
    echo "Uninstalled from $host. Revoke it in Beheer → Machines (or: make admin ARGS='machine revoke -name $name')."
    exit 0 ;;
esac

umask 077
out=$(mktemp -d)
trap 'rm -rf -- "$out"' EXIT
VERSION="$(deploy/version.sh)"
echo "==> building linux/$GOARCH ($VERSION)"
CGO_ENABLED=0 GOOS=linux GOARCH="$GOARCH" \
  go build -buildvcs=false -trimpath -ldflags "-s -w -X github.com/stronk-dev/akkoord/internal/version.Version=$VERSION" -o "$out/akkoord" ./cmd/akkoord
flags='' rw=''
[[ -n $store ]] && { flags+=" -store $store"; rw+=" $store"; }
[[ -n $catalogue ]] && { flags+=" -catalogue $catalogue"; rw+=" $catalogue"; }
[[ -n $kinds ]] && flags+=" -kinds $kinds"
sed -e "s|@FLAGS@|${flags# }|" -e "s|@RW@|${rw:+ReadWritePaths=${rw# }}|" deploy/machine/akkoord-machine.service.in > "$out/akkoord-machine.service"

echo "==> plan for $host"
echo "    binary   /opt/akkoord-machine/akkoord ($VERSION)"
echo "    unit     akkoord-machine.service (user akkoord-machine, state /var/lib/akkoord-machine)"
echo "    folders  ${store:-no store folder}${catalogue:+, catalogue $catalogue}${kinds:+, kinds $kinds}"

if [[ $action == install && -z $code ]]; then
  : "${DEPLOY_HOST:?set DEPLOY_HOST (the app host) or pass CODE from Beheer}"
  echo "==> asking the app on $DEPLOY_HOST for a join code for $name"
  code=$(ssh "$DEPLOY_HOST" "runuser -u akkoord -- '$DEPLOY_DIR/akkoord' admin machine code -name '$name' -ttl 15m -data '$AKKOORD_DATA'") ||
    usage_error 'no code: is AKKOORD_MACHINES_LISTEN set on the app, and is the name free?'
  [[ $code =~ ^AKM1- ]] || usage_error 'the app returned no join code'
fi

echo "==> installing on $host"
ssh "$host" "mkdir -p /opt/akkoord-machine"
rsync -az "$out/akkoord" "$host:/opt/akkoord-machine/akkoord.new"
rsync -az "$out/akkoord-machine.service" "$host:/opt/akkoord-machine/akkoord-machine.service"
ssh "$host" "set -e
  id akkoord-machine >/dev/null 2>&1 || useradd --system --user-group --no-create-home --home-dir /var/lib/akkoord-machine --shell /usr/sbin/nologin akkoord-machine
  install -d -m 0700 -o akkoord-machine -g akkoord-machine /etc/akkoord-machine /var/lib/akkoord-machine
  for d in $store $catalogue; do install -d -m 0700 -o akkoord-machine -g akkoord-machine \"\$d\"; done
  chmod 0755 /opt/akkoord-machine/akkoord.new
  mv -f /opt/akkoord-machine/akkoord.new /opt/akkoord-machine/akkoord
  install -m 0644 /opt/akkoord-machine/akkoord-machine.service /etc/systemd/system/akkoord-machine.service
  systemctl daemon-reload
  systemctl enable akkoord-machine >/dev/null"
if [[ -n $code ]]; then
  # The code goes over stdin, never on a command line or in a log.
  printf '%s\n' "$code" | ssh "$host" "umask 077; cat > /etc/akkoord-machine/join && chown akkoord-machine:akkoord-machine /etc/akkoord-machine/join"
fi
ssh "$host" "systemctl restart akkoord-machine"

if [[ $action == upgrade || -z ${DEPLOY_HOST:-} ]]; then
  echo "Done. Check Beheer → Machines."
  exit 0
fi
echo "==> waiting until $name reports in"
for _ in $(seq 1 30); do
  if ssh "$DEPLOY_HOST" "runuser -u akkoord -- '$DEPLOY_DIR/akkoord' admin machine list -json -data '$AKKOORD_DATA'" |
    python3 -c 'import json,sys; sys.exit(0 if any(m["name"]==sys.argv[1] and m["state"]=="active" and m["fresh"] for m in json.load(sys.stdin)) else 1)' "$name"; then
    ssh "$DEPLOY_HOST" "runuser -u akkoord -- '$DEPLOY_DIR/akkoord' admin machine list -data '$AKKOORD_DATA'" | grep -E "^(NAME|$name )" || true
    echo "$name linked. Choose in Beheer → Machines what $name does."
    exit 0
  fi
  sleep 2
done
echo "$name did not report in within a minute: make machine HOST=$host ACTION=status" >&2
exit 1

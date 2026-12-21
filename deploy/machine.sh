#!/usr/bin/env bash
# Add a machine to the Akkoord app, from the operator's laptop (DESIGN §9,
# TOPOLOGY §11). The machine runs the same release in machine mode and dials
# the app's private machine listener (AKKOORD_MACHINES_LISTEN) over mutual TLS.
#
#   make machine HOST=user@kelder NAME=kelder [SPACES=/srv] [STORE=/srv/recordings] [CATALOGUE=/srv/catalogus] [KINDS=peaks,proxy]
#   make machine HOST=user@kelder CODE=AKM1-…          a code from Beheer → Machines → Machine toevoegen
#   make machine HOST=user@kelder ADOPT=storage        take over the old storage worker on that host
#   make machine HOST=user@app ADOPT=stems             take over the old Partijen worker on that host
#   make machine HOST=user@kelder ACTION=upgrade       new binary, same link (ADOPT=stems again after make stems ACTION=update)
#   make machine HOST=user@kelder ACTION=plan          what install or upgrade would do
#   make machine HOST=user@kelder ACTION=status
#   make machine HOST=user@kelder ACTION=uninstall [PURGE=yes]   keeps its folders and state unless PURGE=yes
#
# Optional host limits: STORE_MOUNT, STORE_BACKING (comma-separated),
# STORE_BUDGET_MIB, CATALOGUE_BUDGET_MIB, DEVICES (Partijen: cpu, cuda or
# GPU indices). ADOPT reads these from the old worker's settings on the host,
# stops the old service and hands its folders to the machine; data, keys and
# the old settings stay in place. See deploy/machine/README.md.
#
# Without CODE, it asks the app host (DEPLOY_HOST) for a single-use code by
# running the installed app binary by its known path ($DEPLOY_DIR/akkoord
# admin machine code), never an `akkoord` on PATH. The code travels over SSH
# stdin into /etc/akkoord-machine/join and is never printed. The binary is
# built here and installed at /opt/akkoord-machine/akkoord. HOST may be the
# app host itself; the listener is then on loopback.
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ ${1:-} == --verified ]]; then exec bash deploy/verified-role.sh machine "${@:2}"; fi
usage_error() { echo "machine: $*" >&2; exit 2; }
# Never inherit per-machine choices from deploy.env.
action=${ACTION:-install}
host=${HOST:-}
name=${NAME:-}
code=${CODE:-}
store=${STORE:-}
catalogue=${CATALOGUE:-}
spaces=${SPACES:-}
kinds=${KINDS:-}
purge=${PURGE:-}
adopt=${ADOPT:-}
mount=${STORE_MOUNT:-}
backing=${STORE_BACKING:-}
budget=${STORE_BUDGET_MIB:-}
catbudget=${CATALOGUE_BUDGET_MIB:-}
devices=${DEVICES:-}
stems=
# shellcheck source=deploy/env.sh
source deploy/env.sh
if [[ -n ${AKKOORD_UPDATE_HOME:-} && $action == upgrade ]]; then
  usage_error "Managed installation. Select the affected target with the update command, then resume the verified plan."
fi
GOARCH="${GOARCH:-amd64}"

case "$action" in install|upgrade|plan|status|uninstall) ;; *) usage_error 'ACTION must be install, upgrade, plan, status or uninstall' ;; esac
case "$adopt" in ''|storage|stems) ;; *) usage_error 'ADOPT must be storage or stems' ;; esac
host_pattern='^([a-zA-Z0-9._][a-zA-Z0-9._-]*@)?([a-zA-Z0-9_][a-zA-Z0-9_.-]*|[0-9a-fA-F:]+|\[[0-9a-fA-F:]+\])$'
[[ $host =~ $host_pattern ]] || usage_error 'set HOST=[user@]host for the machine'
dir_pattern='^/[a-zA-Z0-9_./-]+$'
# ADOPT: the old worker's own settings, read on the host (never sent anywhere).
if [[ -n $adopt && $action != status && $action != uninstall ]]; then
  if [[ $adopt == storage ]]; then
    read -r store mount backing budget catalogue catbudget < <(ssh "$host" "python3 -I -c '
import json
c = json.load(open(\"/etc/akkoord-storage/config.json\"))
v = [c.get(\"root\", \"\"), c.get(\"mount\", \"\"), \",\".join(c.get(\"backing\") or []), c.get(\"budget_mib\", 0), c.get(\"catalogue_dir\", \"\"), c.get(\"catalogue_budget_mib\", 0)]
print(\" \".join(str(x) if x not in (\"\", 0) else \"-\" for x in v))'") || usage_error "no old storage worker settings on $host (/etc/akkoord-storage/config.json)"
    for v in store mount backing budget catalogue catbudget; do [[ ${!v} == - ]] && printf -v "$v" ''; done
    [[ -n $store ]] || usage_error 'the old storage worker has no pool folder'
  else
    read -r stems devices < <(ssh "$host" "python3 -I -c '
import json
c = json.load(open(\"/opt/akkoord-stems/managed.json\"))[\"current\"]
print(\"/opt/akkoord-stems/code/%s:/opt/akkoord-stems/runtime/%s:/opt/akkoord-stems/models/%s\" % (c[\"code\"], c[\"runtime\"], c[\"models\"]), c[\"devices\"])'") || usage_error "no installed Partijen runtime on $host (make stems ACTION=install)"
    [[ $stems =~ ^/opt/akkoord-stems/code/[a-f0-9]{24}:/opt/akkoord-stems/runtime/[a-f0-9]{24}:/opt/akkoord-stems/models/[a-f0-9]{24}$ ]] || usage_error 'unexpected Partijen installation'
  fi
fi
for d in "$store" "$catalogue" "$mount"; do
  [[ -z $d || ( $d =~ $dir_pattern && $d/ != */../* && $d/ != */./* ) ]] || usage_error 'STORE, STORE_MOUNT and CATALOGUE must be absolute folders without spaces'
done
backing_pattern='^/[a-zA-Z0-9_./-]+(,/[a-zA-Z0-9_./-]+)*$'
[[ -z $spaces || $spaces =~ $backing_pattern ]] || usage_error 'SPACES is a comma-separated list of absolute folders'
grants=${spaces//,/ }
count=0
for d in $grants; do
  count=$((count+1))
  [[ $count -le 16 && ${#d} -le 180 && $d/ != */../* && $d/ != */./* && $d/ != *//* ]] || usage_error 'SPACES requires up to 16 clean absolute paths'
done
[[ -z $backing || $backing =~ $backing_pattern ]] || usage_error 'STORE_BACKING is a comma-separated list of absolute folders'
for n in "$budget" "$catbudget"; do [[ -z $n || $n =~ ^[1-9][0-9]{0,9}$ ]] || usage_error 'budgets are whole MiB'; done
devices_pattern='^(cpu|cuda|auto|[0-9]{1,3}(,[0-9]{1,3}){0,31})$'
[[ -z $devices || $devices =~ $devices_pattern ]] || usage_error 'DEVICES must be cpu, cuda, auto or GPU indices such as 0,2'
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
if [[ -n $spaces ]]; then
  flags+=" -spaces $spaces"
  rw+=" $grants"
fi
[[ -n $store ]] && { flags+=" -store $store"; rw+=" $store"; }
[[ -n $mount ]] && flags+=" -store-mount $mount"
[[ -n $backing ]] && flags+=" -store-backing $backing"
[[ -n $budget ]] && flags+=" -store-budget-mib $budget"
[[ -n $catalogue ]] && { flags+=" -catalogue $catalogue"; rw+=" $catalogue"; }
[[ -n $catbudget ]] && flags+=" -catalogue-budget-mib $catbudget"
[[ -n $kinds ]] && flags+=" -kinds $kinds"
if [[ -n $stems ]]; then
  IFS=: read -r stemcode runtime models <<<"$stems"
  flags+=" -script $stemcode/worker.py -python $runtime/bin/python -models $models"
fi
[[ -n $devices ]] && flags+=" -devices $devices"
devs=yes
[[ -n $devices && $devices != cpu ]] && devs=no # a GPU needs its device nodes
sed -e "s|@FLAGS@|${flags# }|" -e "s|@RW@|${rw:+ReadWritePaths=${rw# }}|" -e "s|@PRIVATEDEVICES@|$devs|" \
  deploy/machine/akkoord-machine.service.in > "$out/akkoord-machine.service"

# An upgrade without settings keeps the installed unit, so a deploy never
# drops a machine's folders, Partijen runtime or devices.
keep=no
if [[ ( $action == upgrade || $action == plan ) && -z $spaces$store$mount$backing$budget$catalogue$catbudget$kinds$stems$devices ]]; then
  if current=$(ssh "$host" "sed -n 's|^ExecStart=/opt/akkoord-machine/akkoord machine -state /var/lib/akkoord-machine -join /etc/akkoord-machine/join *||p' /etc/systemd/system/akkoord-machine.service 2>/dev/null"); then
    keep=yes
  elif [[ $action == upgrade ]]; then
    usage_error "no installed machine on $host (ACTION=install)"
  fi
fi
echo "==> plan for $host"
echo "    binary   /opt/akkoord-machine/akkoord ($VERSION)"
if [[ $keep == yes ]]; then
  echo "    unit     keeps the installed akkoord-machine.service"
  echo "    flags   ${current:+ $current}${current:- none}"
else
  echo "    unit     akkoord-machine.service (user akkoord-machine, state /var/lib/akkoord-machine)"
  echo "    folders  ${store:-no store folder}${catalogue:+, catalogue $catalogue}${kinds:+, kinds $kinds}"
  echo "    flags   ${flags:- none}"
fi
[[ -n $adopt ]] && echo "    adopts   the old $adopt worker: stops it, keeps its data, settings and keys"
if [[ $action == plan ]]; then exit 0; fi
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
  # Only the managed subfolder belongs to the service. Never make,
  # change ownership of or follow a missing or redirected grant root.
  for d in $grants; do
    test -d \"\$d\" && test \"\$(readlink -f \"\$d\")\" = \"\$d\" || exit 1
    test -z \"\$(find \"\$d\" -maxdepth 0 -perm /022 -print)\" || exit 1
    test ! -L \"\$d/akkoord\" || exit 1
    if [ ! -e \"\$d/akkoord\" ]; then install -d -m 0700 -o akkoord-machine -g akkoord-machine \"\$d/akkoord\"; fi
    runuser -u akkoord-machine -- test -w \"\$d/akkoord\"
  done
  if [ '$adopt' = storage ]; then
    # The old worker stops for good; its folders change owner, nothing else.
    systemctl disable --now akkoord-storage 2>/dev/null || true
    for d in $store $catalogue; do chown -R akkoord-machine:akkoord-machine \"\$d\"; done
  fi
  if [ '$adopt' = stems ]; then
    # The loopback worker and its token close; the runtime and models stay
    # for make stems ACTION=update. The app no longer reads the drop-in.
    systemctl disable --now akkoord-stems 2>/dev/null || true
    rm -f /etc/systemd/system/akkoord.service.d/stems.conf /etc/akkoord-stems/token
  fi
  chmod 0755 /opt/akkoord-machine/akkoord.new
  mv -f /opt/akkoord-machine/akkoord.new /opt/akkoord-machine/akkoord
  if [ '$keep' != yes ]; then install -m 0644 /opt/akkoord-machine/akkoord-machine.service /etc/systemd/system/akkoord-machine.service; fi
  rm -f /opt/akkoord-machine/akkoord-machine.service
  systemctl daemon-reload
  systemctl enable akkoord-machine >/dev/null"
if [[ -n $code ]]; then
  [[ $code =~ ^AKM1- ]] || usage_error 'refusing to write something other than a join code'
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
    duty=''
    case "$adopt" in
      storage) duty=class:recordings
        [[ -n $catalogue ]] && duty+=,class:catalogue ;;
      stems) duty=job:parts ;;
    esac
    if [[ -n $duty ]]; then
      # The duties the old worker had, so nothing waits after the switch.
      ssh "$DEPLOY_HOST" "runuser -u akkoord -- '$DEPLOY_DIR/akkoord' admin machine duty -name '$name' -add '$duty' -data '$AKKOORD_DATA'" ||
        { echo "Give $name its duties in Beheer → Machines ($duty)." >&2; exit 1; }
    fi
    echo "$name linked. Choose in Beheer → Machines what $name does."
    exit 0
  fi
  sleep 2
done
echo "$name did not report in within a minute: make machine HOST=$host ACTION=status" >&2
exit 1

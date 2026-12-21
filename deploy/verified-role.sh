#!/usr/bin/env bash
# Exact executable path in the two native role installers. Only for upgrades
# of already active installations. Never recreate the user, unit or link.
set -euo pipefail
[[ $# == 9 ]] || exit 2
role=$1 phase=$2 host=$3 arch=$4 dir=$5 addr=$6 tag=$7 binary=$8 nonce=$9
[[ $host =~ ^([a-zA-Z0-9._][a-zA-Z0-9._-]*@)?([a-zA-Z0-9_][a-zA-Z0-9_.-]*|\[[0-9a-fA-F:]+\])$ ]] || exit 2
[[ $dir =~ ^/[a-zA-Z0-9_./+-]+$ && $dir/ != */../* && $dir/ != */./* && $dir != *//* ]] || exit 2
[[ $addr =~ ^([a-zA-Z0-9_.-]+|\[[0-9a-fA-F:.]+\]):[0-9]{1,5}$ ]] || exit 2
[[ $tag =~ ^v[0-9]{4}\.[0-9]{2}\.[0-9]{2}(\.[0-9]+)?$ && $binary =~ ^[0-9a-f]{64}$ && $nonce =~ ^[0-9a-f]{32}$ ]] || exit 2
case "$arch" in amd64) cpu=x86_64;; arm64) cpu=aarch64;; *) exit 2;; esac
case "$role" in
  app) unit=akkoord ;;
  machine) [[ $dir == /opt/akkoord-machine ]] || exit 2; unit=akkoord-machine ;;
  *) exit 2 ;;
esac
case "$phase" in inspect|stage|switch|discard) ;; *) exit 2;; esac
# Keep stdin available for just the selected binary. No remote command
# construction from settings outside the validated fields above.
exec ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -- "$host" "
  set -eu
  unit='$unit'
  phase='$phase'
  cd '$dir'
  new='.akkoord-$nonce'
  if [ \"\$phase\" = discard ]; then rm -f -- \"\$new\"; exit; fi
  test \"\$(uname -m)\" = '$cpu'
  test -x akkoord && test ! -L akkoord || exit 1
  systemctl is-enabled --quiet \"\$unit\"
  systemctl is-active --quiet \"\$unit\"
  running() {
    test akkoord -ef /proc/\$(systemctl show -p MainPID --value \"\$unit\")/exe
  }
  healthy() {
    running && systemctl is-active --quiet \"\$unit\" &&
      { test \"\$unit\" != akkoord || test \"\$(curl -fs --max-time 3 'http://$addr/healthz')\" = 'ok $tag'; }
  }
  matches() {
    test -f \"\$1\" && test ! -L \"\$1\" &&
      echo '$binary  '\"\$1\" | sha256sum -c --status
  }
  # Only resume the gap between rename and restart for this exact digest.
  running || { matches akkoord && test \"\$(readlink /proc/\$(systemctl show -p MainPID --value \"\$unit\")/exe)\" = '$dir/akkoord (deleted)'; } || exit 1
  case \"\$phase\" in
    inspect)
      if matches akkoord && healthy; then echo current; else echo update; fi ;;
    stage)
      umask 077
      (set -C; : > \"\$new\")
      trap 'rm -f -- \"\$new\"' EXIT
      cat > \"\$new\"
      matches \"\$new\"
      chmod 0755 \"\$new\"
      test \"\$(runuser -u \"\$unit\" -- ./\$new -version)\" = '$tag'
      if [ \"\$unit\" = akkoord ]; then
        runuser -u akkoord -- ./\$new -check-migrations -data /var/lib/akkoord/akkoord.db
      fi
      trap - EXIT ;;
    switch)
      matches \"\$new\"
      mv -fT -- \"\$new\" akkoord
      systemctl restart \"\$unit\"
      for attempt in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
        if healthy && matches akkoord; then exit 0; fi
        if systemctl is-failed --quiet \"\$unit\"; then break; fi
        sleep 1
      done
      exit 1 ;;
  esac"

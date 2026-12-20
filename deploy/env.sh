# Sourced by the deploy scripts: fills unset variables from deploy/deploy.env.
if [[ -f deploy/deploy.env ]]; then
  while IFS='=' read -r k v; do
    [[ -z "$k" || "$k" == \#* ]] && continue
    [[ -z "${!k:-}" ]] && export "$k=$v"
  done < deploy/deploy.env
fi
DEPLOY_DIR="${DEPLOY_DIR:-/var/www/akkoord}"
AKKOORD_ADDR="${AKKOORD_ADDR:-127.0.0.1:8080}"
AKKOORD_DATA=/var/lib/akkoord/akkoord.db
# The private machine listener (make machine). Loopback by default, so a
# machine on the app host works; add a private LAN address for other hosts.
# "off" closes it.
AKKOORD_MACHINES_LISTEN="${AKKOORD_MACHINES_LISTEN:-127.0.0.1:42090}"

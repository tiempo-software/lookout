#!/usr/bin/env bash
# One-time preparation for running the hub with docker compose (no sudo needed):
#   writes .env (random session secret, your uid/gid), creates ./data, and generates the Caddyfile
#   for this machine's hostname and LAN IP. Safe to re-run: existing .env is kept, Caddyfile is rewritten.
#
#   deploy/docker/setup.sh [--hosts "atreides.local, 10.10.14.227"] [--http-port 8080]
set -euo pipefail
REPO=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
cd "$REPO"

HOSTS=""; HTTP_PORT=8080
while [[ $# -gt 0 ]]; do
  case "$1" in
    --hosts) HOSTS="$2"; shift 2;;
    --http-port) HTTP_PORT="$2"; shift 2;;
    -h|--help) sed -n '2,8p' "$0"; exit 0;;
    *) echo "unknown option $1"; exit 2;;
  esac
done

LAN_IP=$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src"){print $(i+1); exit}}' || true)
[[ -n "$LAN_IP" ]] || LAN_IP=$(hostname -I 2>/dev/null | awk '{print $1}' || true)
HOST_SHORT=$(hostname -s 2>/dev/null || hostname)
[[ -n "$HOSTS" ]] || HOSTS="$HOST_SHORT.local, $HOST_SHORT${LAN_IP:+, $LAN_IP}"

if [[ ! -f .env ]]; then
  sed -e "s|^SESSION_SECRET=.*|SESSION_SECRET=$(openssl rand -hex 32)|" \
      -e "s|^LOG_PRETTY=.*|LOG_PRETTY=0|" \
      -e "s|^DATA_DIR=.*|DATA_DIR=/data|" .env.example > .env
  chmod 600 .env
  echo "wrote .env"
fi
grep -q '^LOOKOUT_UID=' .env || printf 'LOOKOUT_UID=%s\nLOOKOUT_GID=%s\n' "$(id -u)" "$(id -g)" >> .env
mkdir -p data/logs data/recordings

HTTP_HOSTS=$(echo "$HOSTS" | tr ',' '\n' | sed 's/^ *//; s/ *$//' | awk -v p="$HTTP_PORT" 'NF{printf "%shttp://%s:%s", (n++?", ":""), $0, p}')
sed -e "s|__HOSTS__|$HOSTS|" -e "s|__HTTP_HOSTS__|$HTTP_HOSTS|" -e "s|__HTTP_PORT__|$HTTP_PORT|" \
  deploy/docker/Caddyfile.template > deploy/docker/Caddyfile
echo "wrote deploy/docker/Caddyfile for: $HOSTS  (HTTP on :$HTTP_PORT for /ca.crt only)"

FIRST=$(echo "$HOSTS" | cut -d, -f1 | sed 's/^ *//; s/ *$//')
cat <<MSG

next:   docker compose up -d --build
open:   https://$FIRST/            (first visit creates the admin account)
iOS:    http://${LAN_IP:-$FIRST}:$HTTP_PORT/ca.crt  -> install the profile, then enable it under
        Settings > General > About > Certificate Trust Settings
logs:   docker compose logs -f hub | mediamtx | caddy
update: git pull && docker compose up -d --build
MSG

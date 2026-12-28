#!/usr/bin/env bash
# One-time preparation for running the hub with docker compose (no sudo needed):
#   writes .env (random session secret, your uid/gid), creates ./data, and generates the Caddyfile
#   for this machine's hostname and LAN IP. Safe to re-run: existing .env is kept, Caddyfile is rewritten.
#
#   deploy/docker/setup.sh [--hosts "atreides.local, 10.10.14.227"] [--http-port 8080] [--port 3100]
#   --port is the hub's localhost port (default 3000; change it if another container already uses it).
set -euo pipefail
REPO=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
cd "$REPO"

HOSTS=""; HTTP_PORT=8080; PORT=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --hosts) HOSTS="$2"; shift 2;;
    --http-port) HTTP_PORT="$2"; shift 2;;
    --port) PORT="$2"; shift 2;;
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
if [[ -n "$LAN_IP" ]]; then
  grep -q '^CA_CERT_URL=' .env && sed -i.bak "s|^CA_CERT_URL=.*|CA_CERT_URL=http://$LAN_IP:$HTTP_PORT/ca.crt|" .env && rm -f .env.bak || echo "CA_CERT_URL=http://$LAN_IP:$HTTP_PORT/ca.crt" >> .env
fi
if [[ -n "$PORT" ]]; then
  sed -i.bak "s|^PORT=.*|PORT=$PORT|" .env && rm -f .env.bak
fi
PORT=$(grep '^PORT=' .env | cut -d= -f2); PORT=${PORT:-3000}
if command -v ss >/dev/null && ss -ltn 2>/dev/null | awk '{print $4}' | grep -qE "[:.]$PORT$"; then
  if curl -fsS -m 2 "http://127.0.0.1:$PORT/healthz" 2>/dev/null | grep -q '"ok":true'; then
    echo "port $PORT is already served by a running Lookout hub (fine on a re-run)"
  else
    echo "!! something already listens on port $PORT; re-run with --port <free port> (the hub only binds it on 127.0.0.1)"
  fi
fi
mkdir -p data/logs data/recordings

HTTP_HOSTS=$(echo "$HOSTS" | tr ',' '\n' | sed 's/^ *//; s/ *$//' | awk -v p="$HTTP_PORT" 'NF{printf "%shttp://%s:%s", (n++?", ":""), $0, p}')
sed -e "s|__HOSTS__|$HOSTS|" -e "s|__HTTP_HOSTS__|$HTTP_HOSTS|" -e "s|__HTTP_PORT__|$HTTP_PORT|" -e "s|__PORT__|$PORT|" \
  deploy/docker/Caddyfile.template > deploy/docker/Caddyfile
echo "wrote deploy/docker/Caddyfile for: $HOSTS  (HTTP on :$HTTP_PORT for /ca.crt only; hub on 127.0.0.1:$PORT)"

FIRST=$(echo "$HOSTS" | cut -d, -f1 | sed 's/^ *//; s/ *$//')
cat <<MSG

next:   docker compose up -d --build
open:   https://$FIRST/            (first visit creates the admin account)
iOS:    http://${LAN_IP:-$FIRST}:$HTTP_PORT/ca.crt  -> install the profile, then enable it under
        Settings > General > About > Certificate Trust Settings
ufw:    sudo ufw allow 443/tcp && sudo ufw allow $HTTP_PORT/tcp && sudo ufw allow 8189   (8189 is tcp+udp)
logs:   docker compose logs -f hub | mediamtx | caddy
update: git pull && docker compose up -d --build
MSG

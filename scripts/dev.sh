#!/usr/bin/env bash
# Local development: runs the hub web app and MediaMTX together on this machine.
# On macOS, add a camera of source "mac" in Settings (device 0 = FaceTime camera, audio 1 = built-in mic;
# run `ffmpeg -f avfoundation -list_devices true -i ""` to list indexes).
#
#   npm run dev:all          # http://127.0.0.1:3000
set -euo pipefail
ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$ROOT"

[[ -f .env ]] || { cp .env.example .env; sed -i.bak "s/^SESSION_SECRET=.*/SESSION_SECRET=$(openssl rand -hex 32)/" .env && rm -f .env.bak; echo "created .env"; }
[[ -d node_modules ]] || npm install
scripts/get-mediamtx.sh >/dev/null

export DATA_DIR=${DATA_DIR:-data}
mkdir -p "$DATA_DIR/logs"

cleanup() { echo; echo "stopping…"; kill 0 2>/dev/null || true; }
trap cleanup EXIT INT TERM

echo "▶ hub:      http://127.0.0.1:${PORT:-3000}"
npx tsx watch src/server.ts &
HUB=$!

# wait for the hub to generate the MediaMTX config
for _ in $(seq 60); do [[ -f "$DATA_DIR/mediamtx.yml" ]] && break; sleep 0.5; done
[[ -f "$DATA_DIR/mediamtx.yml" ]] || { echo "hub did not write $DATA_DIR/mediamtx.yml" >&2; exit 1; }

echo "▶ mediamtx: $DATA_DIR/mediamtx.yml (log: $DATA_DIR/logs/mediamtx.log)"
.cache/mediamtx/mediamtx "$DATA_DIR/mediamtx.yml" 2>&1 | while IFS= read -r line; do echo "[mediamtx] $line"; done &

wait $HUB

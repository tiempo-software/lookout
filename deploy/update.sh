#!/usr/bin/env bash
# Pull the latest code from GitHub and restart what changed. Safe to run repeatedly.
#   ./deploy/update.sh          (no sudo needed unless MediaMTX version changed)
set -euo pipefail
REPO=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$REPO"
. deploy/versions.env

echo "--> git pull"
BEFORE=$(git rev-parse HEAD)
git pull --ff-only
AFTER=$(git rev-parse HEAD)
[[ "$BEFORE" != "$AFTER" ]] && git --no-pager log --oneline "$BEFORE..$AFTER" | sed 's/^/    /'

ROLE=node; [[ -f /etc/systemd/system/lookout.service ]] && ROLE=hub
echo "--> role: $ROLE"

if ! /usr/local/bin/mediamtx --version 2>/dev/null | grep -q "$MEDIAMTX_VERSION"; then
  echo "--> MediaMTX version changed to $MEDIAMTX_VERSION; re-run: sudo ./deploy/install.sh --role $ROLE  (keeps your settings)"
fi

if [[ $ROLE == hub ]]; then
  echo "--> npm ci && build"
  npm ci --no-audit --no-fund
  npm run build
  echo "--> restarting hub"
  sudo systemctl restart lookout.service
  sleep 2
  sudo systemctl restart lookout-mediamtx.service
  sudo systemctl --no-pager --lines=0 status lookout.service lookout-mediamtx.service | grep -E 'Active|●' || true
else
  echo "--> regenerating node config"
  sudo "$REPO/deploy/gen-node-config.sh"
  sudo systemctl restart lookout-mediamtx.service
  sudo systemctl --no-pager --lines=0 status lookout-mediamtx.service | grep -E 'Active|●' || true
fi
echo "done."

#!/usr/bin/env bash
# Downloads the pinned, checksum-verified MediaMTX release for local development.
#   scripts/get-mediamtx.sh [destination-dir]   (default: .cache/mediamtx)
set -euo pipefail
ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
DEST=${1:-$ROOT/.cache/mediamtx}
exec "$ROOT/deploy/fetch-mediamtx.sh" "$DEST/mediamtx"

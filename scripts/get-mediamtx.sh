#!/usr/bin/env bash
# Downloads the pinned MediaMTX release for this machine.
#   scripts/get-mediamtx.sh [destination-dir]   (default: .cache/mediamtx)
set -euo pipefail
ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
. "$ROOT/deploy/versions.env"
eval "$("$ROOT/deploy/detect.sh")"
DEST=${1:-$ROOT/.cache/mediamtx}
[[ "$MTX_ARCH" != unknown ]] || { echo "unsupported platform $OS/$ARCH" >&2; exit 1; }

if [[ -x "$DEST/mediamtx" ]] && "$DEST/mediamtx" --version 2>/dev/null | grep -q "$MEDIAMTX_VERSION"; then
  echo "mediamtx $MEDIAMTX_VERSION already in $DEST"; exit 0
fi
mkdir -p "$DEST"
URL="https://github.com/bluenviron/mediamtx/releases/download/${MEDIAMTX_VERSION}/mediamtx_${MEDIAMTX_VERSION}_${MTX_ARCH}.tar.gz"
echo "downloading $URL"
TMP=$(mktemp -d)
curl -fsSL "$URL" -o "$TMP/mtx.tgz"
tar -xzf "$TMP/mtx.tgz" -C "$TMP"
install -m 755 "$TMP/mediamtx" "$DEST/mediamtx"
rm -rf "$TMP"
echo "installed $("$DEST/mediamtx" --version) to $DEST/mediamtx"

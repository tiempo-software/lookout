#!/usr/bin/env bash
# Downloads the pinned MediaMTX release for this machine, verifies its SHA-256 against deploy/versions.env,
# and installs the binary to the path given as $1. Used by install.sh and scripts/get-mediamtx.sh.
set -euo pipefail
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
. "$HERE/versions.env"
eval "$("$HERE/detect.sh")"
DEST=${1:?destination path for the mediamtx binary}
[[ "$MTX_ARCH" != unknown ]] || { echo "unsupported platform $OS/$ARCH" >&2; exit 1; }

if [[ -x "$DEST" ]] && "$DEST" --version 2>/dev/null | grep -q "$MEDIAMTX_VERSION"; then
  echo "mediamtx $MEDIAMTX_VERSION already installed at $DEST"; exit 0
fi

SUM_VAR="MEDIAMTX_SHA256_$(echo "$MTX_ARCH" | tr '[:lower:]' '[:upper:]')"
EXPECTED=${!SUM_VAR:-}
[[ -n "$EXPECTED" ]] || { echo "no checksum for $MTX_ARCH in versions.env" >&2; exit 1; }

URL="https://github.com/bluenviron/mediamtx/releases/download/${MEDIAMTX_VERSION}/mediamtx_${MEDIAMTX_VERSION}_${MTX_ARCH}.tar.gz"
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
echo "downloading $URL"
curl -fsSL "$URL" -o "$TMP/mtx.tgz"
if command -v sha256sum >/dev/null; then ACTUAL=$(sha256sum "$TMP/mtx.tgz" | cut -d' ' -f1); else ACTUAL=$(shasum -a 256 "$TMP/mtx.tgz" | cut -d' ' -f1); fi
[[ "$ACTUAL" == "$EXPECTED" ]] || { echo "CHECKSUM MISMATCH for $MTX_ARCH: expected $EXPECTED got $ACTUAL" >&2; exit 1; }
tar -xzf "$TMP/mtx.tgz" -C "$TMP" mediamtx
mkdir -p "$(dirname "$DEST")"
install -m 755 "$TMP/mediamtx" "$DEST"
echo "installed $("$DEST" --version) to $DEST (sha256 verified)"

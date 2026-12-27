#!/usr/bin/env bash
# Prints facts about this machine as KEY=VALUE lines. Sourced by install.sh; also handy on its own.
set -euo pipefail

OS=$(uname -s)
ARCH=$(uname -m)
MODEL=""
[[ -r /proc/device-tree/model ]] && MODEL=$(tr -d '\0' < /proc/device-tree/model)

IS_PI=0; [[ "$MODEL" == *"Raspberry Pi"* ]] && IS_PI=1
IS_PI5=0; [[ "$MODEL" == *"Raspberry Pi 5"* ]] && IS_PI5=1
HW_H264=0; [[ $IS_PI == 1 && $IS_PI5 == 0 ]] && HW_H264=1

# MediaMTX release asset suffix
case "$OS:$ARCH" in
  Linux:aarch64|Linux:arm64) MTX_ARCH=linux_arm64;;
  Linux:armv7l)              MTX_ARCH=linux_armv7;;
  Linux:armv6l)              MTX_ARCH=linux_armv6;;
  Linux:x86_64)              MTX_ARCH=linux_amd64;;
  Darwin:arm64)              MTX_ARCH=darwin_arm64;;
  Darwin:x86_64)             MTX_ARCH=darwin_amd64;;
  *) MTX_ARCH=unknown;;
esac

# Node.js official tarball arch
case "$ARCH" in
  aarch64|arm64) NODE_ARCH=arm64;;
  armv7l)        NODE_ARCH=armv7l;;
  armv6l)        NODE_ARCH=armv6l;;   # not provided officially for modern Node: nodes don't run the web app
  x86_64)        NODE_ARCH=x64;;
  *)             NODE_ARCH=unknown;;
esac

# Rough capability class
if [[ $IS_PI == 1 ]]; then
  case "$MODEL" in
    *"Zero W"*|*"Zero 2"*|*"Model A"*|*"Model B Rev"*) CLASS=node-only;;   # Zero / original Pi: camera node only
    *"Pi 2"*)  CLASS=hub-light;;    # hub OK if wired; 1-2 cameras
    *"Pi 3"*)  CLASS=hub;;
    *"Pi 4"*|*"Pi 5"*|*"Compute Module"*) CLASS=hub;;
    *)         CLASS=hub-light;;
  esac
else
  CLASS=hub
fi

cat <<OUT
OS=$OS
ARCH=$ARCH
MODEL="$MODEL"
IS_PI=$IS_PI
IS_PI5=$IS_PI5
HW_H264=$HW_H264
MTX_ARCH=$MTX_ARCH
NODE_ARCH=$NODE_ARCH
CLASS=$CLASS
OUT

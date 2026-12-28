#!/usr/bin/env bash
# Lookout: one-shot installer for Raspberry Pi OS (Bookworm or newer). Run from the cloned repository:
#
#   sudo ./deploy/install.sh --role hub                       # web app + MediaMTX + Caddy on this Pi
#   sudo ./deploy/install.sh --role node --camera pi          # camera node: ribbon camera, RTSP out
#   sudo ./deploy/install.sh --role node --camera usb --device /dev/video0 --audio plughw:1,0 --name porch
#   sudo ./deploy/install.sh --role node --camera usb --web   # standalone: watch it at http://<ip>:8889/cam, no hub needed
#
# Options:
#   --role hub|node         required
#   --hostname NAME         set the machine hostname (mDNS: NAME.local). Optional.
#   --camera pi|usb         node only: camera type (default pi)
#   --device PATH           node only: V4L2 device for usb (default /dev/video0)
#   --audio DEV             node only: ALSA device for a microphone (default: none)
#   --name NAME             node only: stream name (default cam) -> rtsp://host:8554/NAME
#   --width/--height/--fps/--bitrate   node only: encoding parameters
#   --web                   node only: also serve MediaMTX's WebRTC/HLS player pages on the LAN (standalone camera)
#   --rtsp-user U --rtsp-pass P   node only: require a username/password to read the stream (recommended)
#   --no-caddy              hub only: skip Caddy (plain HTTP on :3000, LAN-exposed; for testing only)
set -euo pipefail

[[ $EUID -eq 0 ]] || { echo "run with sudo"; exit 1; }
REPO=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
RUN_USER=${SUDO_USER:-pi}
RUN_HOME=$(getent passwd "$RUN_USER" | cut -d: -f6)
. "$REPO/deploy/versions.env"
eval "$("$REPO/deploy/detect.sh")"

ROLE=""; NEW_HOSTNAME=""; CAMERA=pi; DEVICE=/dev/video0; AUDIO=""; NAME=cam; RTSP_USER=""; RTSP_PASS=""
WIDTH=""; HEIGHT=""; FPS=""; BITRATE=""; WITH_CADDY=1; WEB=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --role) ROLE="$2"; shift 2;;
    --hostname) NEW_HOSTNAME="$2"; shift 2;;
    --camera) CAMERA="$2"; shift 2;;
    --device) DEVICE="$2"; shift 2;;
    --audio) AUDIO="$2"; shift 2;;
    --name) NAME="$2"; shift 2;;
    --width) WIDTH="$2"; shift 2;;
    --height) HEIGHT="$2"; shift 2;;
    --fps) FPS="$2"; shift 2;;
    --bitrate) BITRATE="$2"; shift 2;;
    --no-caddy) WITH_CADDY=0; shift;;
    --web) WEB=1; shift;;
    --rtsp-user) RTSP_USER="$2"; shift 2;;
    --rtsp-pass) RTSP_PASS="$2"; shift 2;;
    -h|--help) sed -n '2,20p' "$0"; exit 0;;
    *) echo "unknown option $1"; exit 2;;
  esac
done
[[ "$ROLE" == hub || "$ROLE" == node ]] || { echo "--role hub|node is required"; exit 2; }
if [[ -n "$RTSP_PASS$RTSP_USER" ]]; then
  [[ -n "$RTSP_USER" && -n "$RTSP_PASS" ]] || { echo "--rtsp-user and --rtsp-pass go together"; exit 2; }
  [[ ${#RTSP_PASS} -ge 8 ]] || { echo "--rtsp-pass: at least 8 characters"; exit 2; }
fi
# Encoding defaults. USB cameras deliver MJPEG, which ffmpeg decodes in software before the hardware
# encoder gets it; on a Zero-class board 720p25 saturates every core. The ribbon camera costs almost
# nothing, so it keeps 720p.
if [[ "$CLASS" == node-only && "$CAMERA" == usb ]]; then
  WIDTH=${WIDTH:-640}; HEIGHT=${HEIGHT:-480}; FPS=${FPS:-15}; BITRATE=${BITRATE:-800}
else
  WIDTH=${WIDTH:-1280}; HEIGHT=${HEIGHT:-720}; FPS=${FPS:-25}; BITRATE=${BITRATE:-2000}
fi
[[ "$MTX_ARCH" != unknown ]] || { echo "unsupported platform $OS/$ARCH"; exit 1; }
# The address viewers use: the source IP of the default route. `hostname -I` lists docker0 first on a Docker host.
lan_ip() { ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src"){print $(i+1); exit}}' || true; }

echo "== Lookout installer =="
echo "   model: ${MODEL:-$OS $ARCH}   role: $ROLE   user: $RUN_USER   repo: $REPO"
[[ "$CLASS" == node-only && "$ROLE" == hub ]] && echo "!! This board ($MODEL) is too small for the hub role. It will work for testing, but use a Pi 3 or better as the hub."

step() { echo; echo "--> $*"; }

# ---------------------------------------------------------------- hostname
if [[ -n "$NEW_HOSTNAME" ]]; then
  step "setting hostname to $NEW_HOSTNAME"
  hostnamectl set-hostname "$NEW_HOSTNAME"
  sed -i "s/127.0.1.1.*/127.0.1.1\t$NEW_HOSTNAME/" /etc/hosts
fi
HOSTNAME_NOW=$(hostname)

# ---------------------------------------------------------------- packages
step "installing system packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
PKGS=(curl ca-certificates git ffmpeg alsa-utils avahi-daemon)
if [[ $IS_PI == 1 ]]; then PKGS+=(rpicam-apps v4l-utils); fi
apt-get install -y -qq "${PKGS[@]}"
usermod -aG video,audio "$RUN_USER" 2>/dev/null || true
if [[ $IS_PI == 1 ]] && command -v nmcli >/dev/null; then
  # Wi-Fi power saving on a Pi drops SSH sessions and adds latency to a live stream.
  mkdir -p /etc/NetworkManager/conf.d
  printf '[connection]\nwifi.powersave = 2\n' > /etc/NetworkManager/conf.d/lookout-wifi-powersave.conf
  nmcli general reload conf 2>/dev/null || true
  for dev in $(nmcli -t -f DEVICE,TYPE device 2>/dev/null | awk -F: '$2=="wifi"{print $1}'); do iw dev "$dev" set power_save off 2>/dev/null || true; done
fi
getent group gpio >/dev/null && usermod -aG gpio "$RUN_USER" || true
getent group render >/dev/null && usermod -aG render "$RUN_USER" || true

# ---------------------------------------------------------------- mediamtx
step "installing MediaMTX $MEDIAMTX_VERSION ($MTX_ARCH, checksum verified)"
"$REPO/deploy/fetch-mediamtx.sh" /usr/local/bin/mediamtx

install_unit() { # name, template, sed-expressions...
  local name=$1 tpl=$2; shift 2
  sed "$@" "$tpl" > "/etc/systemd/system/$name"
}

# ================================================================ NODE ROLE
if [[ "$ROLE" == node ]]; then
  step "writing node configuration"
  mkdir -p /etc/lookout /var/log/lookout
  chown "$RUN_USER" /var/log/lookout
  cat > /etc/lookout/node.env <<ENV
CAMERA_TYPE=$CAMERA
CAMERA_NAME=$NAME
DEVICE=$DEVICE
AUDIO=$AUDIO
WIDTH=$WIDTH
HEIGHT=$HEIGHT
FPS=$FPS
BITRATE=$BITRATE
INPUT_FORMAT=mjpeg
HFLIP=0
VFLIP=0
ENCODER=auto
WEB=$WEB
RTSP_USER=$RTSP_USER
RTSP_PASS=$RTSP_PASS
ENV
  chmod 600 /etc/lookout/node.env
  "$REPO/deploy/gen-node-config.sh"
  install_unit lookout-mediamtx.service "$REPO/deploy/systemd/lookout-mediamtx.service" \
    -e "s|__USER__|$RUN_USER|g" -e "s|__WORKDIR__|/etc/lookout|g" \
    -e "s|__CONFIG__|/etc/lookout/mediamtx.yml|g" -e "s|__AFTER__||g"
  systemctl daemon-reload
  systemctl enable --now lookout-mediamtx.service
  systemctl restart lookout-mediamtx.service
  echo
  NODE_IP=$(lan_ip); [[ -n "$NODE_IP" ]] || NODE_IP=$(hostname -I | awk '{print $1}')
  echo "== node ready =="
  if [[ $WEB == 1 ]]; then
    echo "   watch:   http://$NODE_IP:8889/$NAME        (WebRTC, sub-second; tap the speaker icon for sound)"
    echo "            http://$NODE_IP:8888/$NAME        (HLS fallback, a few seconds behind)"
    echo "            Standalone mode is open to the LAN with no login; switch it off (WEB=0) once a hub pulls this node."
  fi
  echo "   stream:  rtsp://$NODE_IP:8554/$NAME"
  if [[ -n "$RTSP_USER" ]]; then
    echo "            user '$RTSP_USER' and the password you gave; enter both on the hub's camera form."
  else
    echo "            No password: anyone on the LAN can read it. Add one with RTSP_USER/RTSP_PASS in /etc/lookout/node.env."
  fi
  echo "            Use the IP (give this Pi a DHCP reservation in your router). MediaMTX on the hub cannot"
  echo "            resolve $HOSTNAME_NOW.local: it is a static Go binary that skips the system's mDNS resolver."
  echo "   edit:    /etc/lookout/node.env  then  sudo $REPO/deploy/gen-node-config.sh && sudo systemctl restart lookout-mediamtx"
  echo "   logs:    journalctl -u lookout-mediamtx -f    (MediaMTX and ffmpeg/rpicam output)"
  echo "   Add it on the hub: Settings -> Cameras -> Source 'Remote node / RTSP URL'."
  exit 0
fi

# ================================================================ HUB ROLE
step "installing Node.js $NODE_MAJOR"
need_node=1
if command -v node >/dev/null; then
  cur=$(node -p 'process.versions.node.split(".")[0]')
  [[ "$cur" -ge 20 ]] && need_node=0
fi
if [[ $need_node == 1 ]]; then
  if [[ "$NODE_ARCH" == arm64 || "$NODE_ARCH" == x64 ]]; then
    # NodeSource apt repository, set up by hand (signed-by keyring) instead of piping their script to bash.
    apt-get install -y -qq gnupg
    curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/nodesource.gpg
    echo "deb [signed-by=/usr/share/keyrings/nodesource.gpg] https://deb.nodesource.com/node_${NODE_MAJOR}.x nodistro main" > /etc/apt/sources.list.d/nodesource.list
    apt-get update -qq && apt-get install -y -qq nodejs
  else
    # armv7l (Pi 2, 32-bit OS): official tarball, verified against nodejs.org's SHASUMS256.txt
    DIST="https://nodejs.org/dist/latest-v${NODE_MAJOR}.x"
    TMP=$(mktemp -d)
    curl -fsSL "$DIST/SHASUMS256.txt" -o "$TMP/SHASUMS256.txt"
    NV=$(grep -o "node-v${NODE_MAJOR}\.[0-9]*\.[0-9]*-linux-${NODE_ARCH}\.tar\.xz" "$TMP/SHASUMS256.txt" | head -1)
    [[ -n "$NV" ]] || { echo "no Node $NODE_MAJOR build for $NODE_ARCH; install Node >= 20 manually and re-run"; exit 1; }
    curl -fsSL "$DIST/$NV" -o "$TMP/$NV"
    (cd "$TMP" && grep " $NV\$" SHASUMS256.txt | sha256sum -c -) || { echo "Node.js checksum mismatch"; exit 1; }
    tar -xJf "$TMP/$NV" -C /usr/local --strip-components=1
    rm -rf "$TMP"
  fi
fi
NODE_BIN=$(command -v node)
echo "node $(node --version) at $NODE_BIN"

step "building the web app"
sudo -u "$RUN_USER" -H bash -c "cd '$REPO' && npm ci --no-audit --no-fund && npm run build"

step "writing .env and data directory"
if [[ ! -f "$REPO/.env" ]]; then
  sed -e "s|^SESSION_SECRET=.*|SESSION_SECRET=$(openssl rand -hex 32)|" \
      -e "s|^LOG_PRETTY=.*|LOG_PRETTY=0|" \
      -e "s|^# CADDY_ROOT_CERT=|CADDY_ROOT_CERT=|" \
      -e "s|^# MEDIAMTX_RESTART_CMD=|MEDIAMTX_RESTART_CMD=|" \
      -e "s|^# MEDIAMTX_JOURNAL_UNIT=|MEDIAMTX_JOURNAL_UNIT=|" "$REPO/.env.example" > "$REPO/.env"
  chown "$RUN_USER" "$REPO/.env"; chmod 600 "$REPO/.env"
fi
grep -q '^MEDIAMTX_JOURNAL_UNIT=' "$REPO/.env" || echo 'MEDIAMTX_JOURNAL_UNIT=lookout-mediamtx' >> "$REPO/.env"
sudo -u "$RUN_USER" mkdir -p "$REPO/data/logs" "$REPO/data/recordings"
# The Logs page reads MediaMTX's journal (that is where ffmpeg/rpicam output ends up).
getent group systemd-journal >/dev/null && usermod -aG systemd-journal "$RUN_USER" || true

step "allowing the hub to restart MediaMTX without a password"
echo "$RUN_USER ALL=(root) NOPASSWD: /bin/systemctl restart lookout-mediamtx, /usr/bin/systemctl restart lookout-mediamtx" > /etc/sudoers.d/lookout
chmod 440 /etc/sudoers.d/lookout

step "installing systemd services"
install_unit lookout.service "$REPO/deploy/systemd/lookout.service" \
  -e "s|__USER__|$RUN_USER|g" -e "s|__REPO__|$REPO|g" -e "s|__NODE__|$NODE_BIN|g"
install_unit lookout-mediamtx.service "$REPO/deploy/systemd/lookout-mediamtx.service" \
  -e "s|__USER__|$RUN_USER|g" -e "s|__WORKDIR__|$REPO/data|g" \
  -e "s|__CONFIG__|$REPO/data/mediamtx.yml|g" -e "s|__AFTER__|lookout.service|g"
systemctl daemon-reload
systemctl enable --now lookout.service lookout-mediamtx.service
systemctl restart lookout.service
sleep 2
systemctl restart lookout-mediamtx.service

# ---------------------------------------------------------------- caddy
LAN_IP=$(lan_ip); [[ -n "$LAN_IP" ]] || LAN_IP=$(hostname -I | awk '{print $1}')
if [[ $WITH_CADDY == 1 ]]; then
  step "installing Caddy (HTTPS with a local certificate authority)"
  if ! command -v caddy >/dev/null; then
    apt-get install -y -qq debian-keyring debian-archive-keyring apt-transport-https gnupg
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
    curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
    apt-get update -qq && apt-get install -y -qq caddy
  fi
  HOSTS="$HOSTNAME_NOW.local, $HOSTNAME_NOW, $LAN_IP"
  HTTP_HOSTS="http://$HOSTNAME_NOW.local, http://$HOSTNAME_NOW, http://$LAN_IP"
  sed -e "s|__HOSTS__|$HOSTS|" -e "s|__HTTP_HOSTS__|$HTTP_HOSTS|" "$REPO/deploy/caddy/Caddyfile.template" > /etc/caddy/Caddyfile
  systemctl enable --now caddy
  systemctl reload caddy || systemctl restart caddy
  # Publish only the CA *certificate* (never the key directory) where the hub can serve it at /ca.crt.
  CADDY_ROOT=/var/lib/caddy/.local/share/caddy/pki/authorities/local/root.crt
  for _ in $(seq 20); do [[ -f "$CADDY_ROOT" ]] && break; sleep 1; done
  mkdir -p /etc/lookout
  if [[ -f "$CADDY_ROOT" ]]; then
    install -m 644 "$CADDY_ROOT" /etc/lookout/ca.crt
    grep -q '^CADDY_ROOT_CERT=' "$REPO/.env" && sed -i 's|^CADDY_ROOT_CERT=.*|CADDY_ROOT_CERT=/etc/lookout/ca.crt|' "$REPO/.env" || echo 'CADDY_ROOT_CERT=/etc/lookout/ca.crt' >> "$REPO/.env"
    grep -q '^CA_CERT_URL=' "$REPO/.env" && sed -i "s|^CA_CERT_URL=.*|CA_CERT_URL=http://$LAN_IP/ca.crt|" "$REPO/.env" || echo "CA_CERT_URL=http://$LAN_IP/ca.crt" >> "$REPO/.env"
    systemctl restart lookout.service
  else
    echo "!! Caddy has not created its root certificate yet; re-run the installer later to publish /ca.crt"
  fi
else
  echo "!! --no-caddy: exposing the app on plain HTTP. Set HOST=0.0.0.0 in .env to reach it from other devices."
fi

echo
echo "== hub ready =="
if [[ $WITH_CADDY == 1 ]]; then
  echo "   open:        https://$HOSTNAME_NOW.local/   or  https://$LAN_IP/"
  echo "   iOS trust:   download http://$LAN_IP/ca.crt on the device, install the profile, then"
  echo "                Settings > General > About > Certificate Trust Settings > enable it. (See README.)"
else
  echo "   open:        http://$LAN_IP:3000/"
fi
echo "   first visit creates the admin account."
echo "   logs:        journalctl -u lookout -f | -u lookout-mediamtx -f | -u caddy -f ; or the Logs page."
echo "   update:      $REPO/deploy/update.sh"

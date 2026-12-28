# Lookout

Self-hosted baby monitor and security camera hub for Raspberry Pi.

A self-hosted camera system that runs entirely on your LAN. One Raspberry Pi (the **hub**) serves a
password-protected website with sub-second video and audio; other Pis (optional **nodes**) can each
add a camera. Phones and tablets watch through a web browser or a home-screen app, on the LAN or
over your home VPN. Nothing leaves the house and no cloud account is involved.

Two modes, switched from the Settings page:

| Mode | What you get |
|---|---|
| **Baby monitor** | One camera at a time with audio level meter, noise alert (flash + beep), night mode (dim red UI, dimmed video), keep-screen-awake, IR illuminator toggle; a 2x2 Cameras grid to pick from (empty slots lead to the camera settings) |
| **Security cameras** | Grid of all cameras with live timestamps, click-through single view, continuous recording with retention, recordings browser |

Both modes share: login with admin/viewer roles, a Settings page, a Logs page (web app, MediaMTX, and
errors reported by phones' browsers), and an optional password-protected RTSP output for Home Assistant.

---

## How it works

```
 Camera node (Pi Zero W)        Camera node (Pi, USB cam + mic)
 ┌──────────────────────┐      ┌──────────────────────┐
 │ MediaMTX             │      │ MediaMTX             │
 │  rpiCamera -> RTSP   │      │  ffmpeg -> RTSP      │
 └──────────┬───────────┘      └──────────┬───────────┘
            │ rtsp://192.168.1.21:8554/cam│ rtsp://192.168.1.22:8554/cam  (user + password)
            ▼                             ▼
 ┌───────────────────────────────────────────────────────────┐
 │ HUB (Raspberry Pi 3 or better)                            │
 │                                                           │
 │  MediaMTX ── local cameras (ribbon / USB) ── pulls nodes  │
 │     │  WebRTC (localhost only)   RTSP :8554 (LAN, opt-in, user+pass) ──▶ Home Assistant / VLC
 │     ▼                                                     │
 │  Hub web app (Node.js) ── login, settings, logs, WHEP proxy
 │     ▼                                                     │
 │  Caddy ── HTTPS :443 with a local certificate authority   │
 └───────────────────────────┬───────────────────────────────┘
                             ▼
                iPad / iPhone / laptop (LAN or VPN)
```

* **[MediaMTX](https://github.com/bluenviron/mediamtx)** does all the media work: reads the Pi
  ribbon camera natively, takes USB cameras through `ffmpeg`, pulls remote nodes over RTSP, records,
  and serves **WebRTC** to browsers. WebRTC is the only option that gives sub-second latency with
  audio on iPhone/iPad Safari.
* **The hub web app** (`src/`) owns the configuration. It generates `data/mediamtx.yml` from your
  settings, proxies the WebRTC signaling (WHEP) to MediaMTX only for logged-in users, and renders the UI.
  MediaMTX itself is bound to localhost, so nothing is reachable without a session.
* **Caddy** terminates HTTPS using its own local CA (`tls internal`). HTTPS matters on iOS: secure
  cookies, the screen wake lock and "Add to Home Screen" all need it.
* A **single-Pi setup is just a hub with a local camera**. Nodes are optional and can be added later.

Media flows directly between the browser and MediaMTX over UDP/TCP port 8189 (encrypted DTLS-SRTP);
only the signaling goes through the web app.

### Why a hub and nodes

The work of a camera system splits into a part that has to happen where the camera is and a part that
is better done once, somewhere central.

* **What has to happen at the camera is small:** capture frames, compress them, put them on the network.
  A Pi Zero does this well because it has a hardware H.264 encoder, is cheap, silent, draws little power
  and is small enough to sit on a shelf near a crib. The node role is deliberately nothing more than
  MediaMTX plus a capture script, so the smallest board you own can do it, and a second camera is just
  another identical box.
* **Everything else is better done once.** Login and sessions, HTTPS, the web pages, recording and
  retention, the Home Assistant feed, and above all fan-out to viewers: when three phones watch the
  nursery, the node still sends one stream to the hub and the hub copies it to the three phones. Without
  a hub each node would need its own web server, accounts and certificate, and would have to relay once
  per viewer on a board with 512 MB.
* **The right workload lands on the right hardware.** The hub needs CPU for the web app, disk for
  recordings, a wired connection and uptime. None of that belongs near a crib. Nodes need to be near the
  subject and nothing else.
* **One place to change things.** Cameras are added, renamed and re-tuned on the hub's Settings page,
  which regenerates the MediaMTX config. A node has a single `/etc/lookout/node.env` and is not touched
  again once it streams. Security has the same shape: a node has one username and password that readers on the
  LAN must present; the hub is the one door viewers go through, with login, HTTPS and the WHEP proxy in
  front of it.

The [standalone camera](#standalone-camera-no-hub-yet) mode is the deliberate exception: MediaMTX's own
player page gets a picture on screen with no hub at all, at the cost of everything the hub provides.
The node does not change when the hub arrives; the hub starts pulling the same RTSP stream and the open
player page is turned off.

---

## Hardware guide

| Board | Role | Notes |
|---|---|---|
| Pi 3 / 3B+ / 4 / 5 | hub (+ its own camera) | Pi 3B has 2.4 GHz Wi-Fi only; wired Ethernet is strongly recommended for the hub |
| Pi 2 | hub (light) or node | No Wi-Fi: needs Ethernet. Fine for 1–2 cameras |
| Pi Zero W / Zero 2 W | node only | Hardware H.264 encoder makes 720p streaming cheap, but it is too small for the web app |
| Pi 5 | hub | No hardware H.264 encoder: software encode, keep to 720p and 1–2 local cameras |

* **Use the Lite image on nodes and on Pi 2/3 hubs.** The Desktop image keeps a display manager, portals and
  a compositor resident; on a 512 MB Zero that leaves too little for ffmpeg and the Pi swaps. An existing
  Desktop install can be switched off without reflashing: `sudo systemctl set-default multi-user.target`
  and reboot.
* **Ribbon cameras never have microphones.** Add a cheap USB mic (works on a Zero W via a USB OTG adapter)
  and set it as the camera's *Audio device*.
* **USB cameras** with built-in mics are the easiest. Check what they can deliver with
  `v4l2-ctl --list-formats-ext -d /dev/video0` (MJPEG at 1280x720 is typical; Logitech C920-class
  cameras output H.264 directly, which the capture script can pass through).
* **Night vision / IR:** the standard Pi camera has an IR-cut filter and sees nearly nothing from an
  IR illuminator. Use the **NoIR** camera module (or a USB camera sold as "night vision") with an
  **850 nm** illuminator placed 1–2 m from the crib, not inside it. 850 nm shows a faint red glow;
  940 nm is invisible but needs a more sensitive sensor. See [IR illuminator control](#ir-illuminator-control).

---

## Quick start on your Mac (development)

Prerequisites: Node.js 20+, `ffmpeg` (`brew install ffmpeg`), `curl`.

```bash
git clone https://github.com/tiempo-software/lookout.git && cd lookout
npm install
npm run dev:all        # downloads MediaMTX into .cache/, starts hub + MediaMTX
```

Open <http://127.0.0.1:3000>, create the admin account, then **Settings → Cameras → Add camera**:

* **Test pattern (no camera)**: colour bars plus a 440 Hz tone. Proves the whole pipeline without any hardware.
* **macOS camera**: device `0` is usually the FaceTime camera, audio `1` the built-in mic. List them with
  `ffmpeg -f avfoundation -list_devices true -i ""`. macOS will ask for Camera and Microphone permission
  for your terminal app (System Settings → Privacy & Security); until granted, ffmpeg hangs or logs
  `Cannot use MacBook Pro Microphone` and the camera shows *offline*.

Save, wait a few seconds, and open **Monitor** (baby mode) or **Cameras** (security mode).

Other commands:

```bash
npm run dev        # hub only (run MediaMTX yourself)
npm test           # unit tests (settings schema, config generator, WHEP proxy, passwords)
npm run typecheck
npm run build && npm start
npm run cli -- list-users | create-user <u> <p> [admin|viewer] | reset-password <u> <p> | write-mediamtx
```

Runtime state lives in `data/` (git-ignored): `settings.json`, `users.json`, `sessions.json`,
`mediamtx.yml`, `logs/`, `recordings/`, `cache/` (segments being played, pruned after an hour).

---

## Installing the hub on a Raspberry Pi

1. Flash **Raspberry Pi OS Lite** (Bookworm or newer) with Raspberry Pi Imager. Use the 64-bit image on
   a Pi 3/4/5 and the 32-bit image on a Pi 2 or Zero. In the imager's settings enable SSH, set the
   user, Wi-Fi (if not wired) and a hostname such as `babymonitor`. Give the hub (and every node) a
   **DHCP reservation** in your router: the HTTPS certificate and the node URLs are tied to the IPs.
2. SSH in, then:

   ```bash
   sudo apt update && sudo apt install -y git
   git clone https://github.com/tiempo-software/lookout.git
   cd lookout
   sudo ./deploy/install.sh --role hub            # add --hostname babymonitor to set the name
   ```

   The installer detects the board, installs ffmpeg/rpicam-apps/Node.js/MediaMTX/Caddy, builds the app,
   writes `.env` with a random session secret, creates systemd services (`lookout`, `lookout-mediamtx`,
   `caddy`) and prints the URL.
3. Open `https://babymonitor.local/` (or the IP it printed). The first visit creates the admin account.
4. **Settings → Cameras → Add camera**, choose *Raspberry Pi camera (ribbon)* or *USB camera*, fill in
   the device (`/dev/video0`) and, for audio, the ALSA device (`arecord -l` lists them; `plughw:1,0` is
   typical for a USB mic or USB camera mic). Save.
5. Set **Network → Additional WebRTC hosts** to the hub's LAN IP (the installer pre-fills the
   addresses it found). If you reach the house through a VPN, also add the address phones use over
   the VPN. This is what the browser connects to for the media itself.

Services and ports on the hub:

| Port | Who | Bound to |
|---|---|---|
| 443 / 80 | Caddy (HTTPS site, `/ca.crt` on HTTP). In Docker the ports are chosen by `setup.sh` | LAN |
| 8189 UDP+TCP | WebRTC media (ICE) | LAN |
| 8554 | RTSP output for Home Assistant / VLC (needs the RTSP username/password from Settings; off by default) | LAN |
| 3000 | hub web app | localhost |
| 8889, 9996, 9997 | MediaMTX WebRTC, playback, control API | localhost |

Useful commands:

```bash
journalctl -u lookout -f      # web app
journalctl -u lookout-mediamtx -f         # streaming server + ffmpeg/rpicam output
journalctl -u caddy -f
sudo systemctl restart lookout-mediamtx   # also available as a button on the Settings page
./deploy/update.sh                # pull from GitHub, rebuild, restart
```

### Running without Caddy (testing only)

`sudo ./deploy/install.sh --role hub --no-caddy` skips HTTPS. Set `HOST=0.0.0.0` in `.env` to reach the
app at `http://<ip>:3000`. Safari on iOS will refuse the wake lock and home-screen mode over plain HTTP.

## Running the hub in Docker

The hub does not have to be a Pi: any Linux box with Docker works, including one that already runs other
containers. Three containers (hub, MediaMTX, Caddy) share the host's network so WebRTC can use the real
LAN address; state lives in `./data` next to the compose file.

```bash
git clone https://github.com/tiempo-software/lookout.git && cd lookout
deploy/docker/setup.sh                # writes .env, ./data and deploy/docker/Caddyfile for this machine
docker compose up -d --build
```

The setup script takes options for a shared box where the usual ports are busy. Re-run it with the
same options after `git pull` (it keeps `.env`), then `docker compose up -d --build`.

| Option | Default | Use it when |
|---|---|---|
| `--https-port 8443` | 443 | another service owns 443. The site is then `https://<host>:8443/`; the port is part of the address, the certificate does not care |
| `--http-port 8080` | 8080 | this port serves only `/ca.crt` over plain HTTP; 80 is left alone because it often belongs to something else |
| `--port 3100` | 3000 | another container already listens on the hub's localhost port |
| `--hosts "name.local, 10.0.0.5"` | `<hostname>.local, <hostname>, <LAN IP>` | the names and IPs the certificate must cover |

Open the firewall for the HTTPS port, the HTTP port and 8189 (TCP and UDP) from your LAN, for example
`sudo ufw allow from 192.168.1.0/24 to any port 8443 proto tcp`. Nothing else needs to be reachable.
A camera plugged into the Docker host itself needs the device passed through; see the comment in
`docker-compose.yml`. Logs: `docker compose logs -f hub` (or `mediamtx`, `caddy`).

---

## Standalone camera (no hub yet)

To see a camera in a browser before you have a hub, install a node with `--web`. It is the normal node
role plus MediaMTX's own WebRTC and HLS player pages, so there is nothing to build on a small Pi:

```bash
sudo ./deploy/install.sh --role node --camera usb --device /dev/video0 --audio plughw:1,0 --name nursery --web --hostname nursery-cam --rtsp-user hub --rtsp-pass 'a-long-password'
```

Then open `http://<pi-ip>:8889/nursery` (WebRTC, sub-second, tap the speaker icon for sound) or
`http://<pi-ip>:8888/nursery` (HLS, a few seconds behind; the fallback if WebRTC will not connect). The
browser asks for the username and password you gave.
Check what the camera can deliver first with `v4l2-ctl --list-formats-ext -d /dev/video0`. `arecord -l`
lists microphones; omit `--audio` if there is none.

**Keep a USB camera small on a Zero.** ffmpeg decodes the camera's MJPEG in software before the hardware
H.264 encoder sees it, and 1280x720 at 25 fps saturates a Zero 2 W (slow page, SSH drops). The installer
therefore defaults a USB camera on Zero-class boards to 640x480, 15 fps, 800 kbps; override with
`--width/--height/--fps/--bitrate`. If the camera offers H.264 itself (`v4l2-ctl` lists `H264`), use
`INPUT_FORMAT=h264` in `/etc/lookout/node.env`: the video is passed through with almost no CPU. The
ribbon camera has none of this cost and keeps 720p. The installer also turns off Wi-Fi power saving on
Pi boards, which otherwise drops SSH sessions and adds latency.

Standalone mode is plain HTTP, so the password crosses the LAN unencrypted, and there is no night
mode, no noise alert and no wake lock: those come with the hub. When the hub is up, add
this node to it as *Remote node / RTSP URL* and turn the pages off again with `WEB=0` in
`/etc/lookout/node.env` followed by `sudo ./deploy/gen-node-config.sh && sudo systemctl restart lookout-mediamtx`.

---

## Adding camera nodes (extra Pis)

On each additional Pi (a Zero W is ideal):

```bash
git clone https://github.com/tiempo-software/lookout.git && cd lookout
sudo ./deploy/install.sh --role node --camera pi --hostname nursery-cam --rtsp-user hub --rtsp-pass 'a-long-password'
# or: --camera usb --device /dev/video0 --audio plughw:1,0 --name porch
# optional: --width 1280 --height 720 --fps 25 --bitrate 2000
```

The node runs only MediaMTX and publishes `rtsp://<node-ip>:8554/cam` (the installer prints the exact
URL). On the hub add a camera with source **Remote node / RTSP URL**, that address, and the node's
username and password. Settings for a node are in `/etc/lookout/node.env` (`RTSP_USER` and `RTSP_PASS`
among them; the file is mode 0600); after editing run `sudo ./deploy/gen-node-config.sh && sudo systemctl restart lookout-mediamtx`.

**Set a password on every node.** Without `--rtsp-user`/`--rtsp-pass` anything on the LAN can watch the
stream, and the installer says so. With them, MediaMTX on the node only serves readers that present the
credentials; the capture script on the node itself still publishes over localhost without one. RTSP
sends the password in the clear, so this keeps casual devices and guests out rather than a determined
attacker on your LAN; the hub's own site is the encrypted door. To add a password to an existing node,
put the two lines in `node.env`, regenerate, restart, then enter the same values on the hub's camera.

**Use the node's IP address, not `nursery-cam.local`.** MediaMTX is a static Go binary that bypasses the
system's mDNS resolver, so a `.local` name that works from the shell on the hub still fails inside
MediaMTX ("no such host" in the MediaMTX log). Give each node a DHCP reservation so the IP stays put. A
plain hostname (`nursery-cam`) works only if your router's DNS resolves DHCP names.

Nodes pull about 2 Mbit/s per camera over Wi-Fi at the default settings; the hub does not re-encode.

### Trimming a node

A camera node only needs MediaMTX, ffmpeg and the network. Two things worth switching off on a Zero,
especially if it was flashed from the Desktop image rather than Lite (the installer does not do this
for you, since it is a judgement call on a shared Pi):

* **Bluetooth.** Unused by Lookout, and on a Zero W / Zero 2 W the Bluetooth and Wi-Fi radios share one
  chip and antenna, so an idle Bluetooth stack still costs Wi-Fi airtime on the link the stream uses.
* **PipeWire** (`pipewire`, `pipewire-pulse`, `wireplumber`, started per login session by the Desktop
  image). ffmpeg reads the microphone straight through ALSA (`plughw:…`), so PipeWire is not involved,
  but when it is running it can grab the same USB mic and leave ffmpeg with *device busy*. About 20 MB
  of RAM as well, which matters on 512 MB.

```bash
# off (both persist across reboots)
sudo systemctl disable --now bluetooth
systemctl --user disable --now pipewire pipewire-pulse wireplumber

# back on, if the Pi is ever reused for something else
sudo systemctl enable --now bluetooth
systemctl --user enable --now pipewire pipewire-pulse wireplumber
```

`htop` on a healthy Zero 2 W node at 1280x720, 20 fps with the hardware encoder shows each core
around 25-35 % and ffmpeg's threads adding up to under one core; that remaining load is the MJPEG
decode of the camera's output. If you see `kswapd0` near the top instead, the Pi is swapping: check for
the desktop (`systemctl get-default` says `graphical.target`) or for `encoder libx264` in
`journalctl -u lookout-mediamtx`.

---

## iPhone / iPad setup

The site's **Help** page (linked from the login page, no login needed) has these steps for iPhone/iPad,
Mac, Windows, Android and Linux, with the hub's own addresses filled in.

1. **Trust the hub's certificate (once per device).** In Safari open `http://<hub-ip>/ca.crt`
   (plain HTTP). Allow the profile download, then install it under *Settings → General → VPN & Device
   Management*. Finally enable it under *Settings → General → About → Certificate Trust Settings*.
   After this `https://babymonitor.local` loads with no warnings.
   *Alternative:* if you own a domain, point a name at the hub's private IP and use a real certificate
   (Caddy DNS challenge); then nothing needs installing.
2. Open the site, log in, tap the share button → **Add to Home Screen**. It then opens full screen like an app.
3. **Sound:** iOS never auto-plays audio. The player starts muted; tap *Tap for sound* once.
4. **Keep the screen on:** enabled by default in baby mode (Screen Wake Lock, Safari 16.4+). iOS still
   dims per your Auto-Lock setting if the page is in the background.
5. **Over a VPN** (WireGuard/Tailscale to the house): everything works the same as on the LAN, as long
   as the hub's LAN IP is listed under *Settings → Network → Additional WebRTC hosts* and UDP 8189
   is reachable through the tunnel.

---

## Settings reference

**Mode** — Baby monitor or Security cameras. The home page, navigation and per-mode features change
immediately. Recording only runs in security mode. Cameras are shared: every camera appears in both
modes, so switching modes never loses one.

The player keeps the site header so the menu stays reachable; the full-screen button in its control bar
hides the header and browser chrome until you leave full screen (Escape, or the same button).

**Cameras** — each has an id (used in URLs and the RTSP path), a name, a source, resolution, FPS,
bitrate, optional audio device and flips. A remote node has a URL plus the node's username and password.

| Source | Use for | How it is captured |
|---|---|---|
| Raspberry Pi camera (ribbon) | hub's own ribbon camera | MediaMTX native `rpiCamera` (video only) or `rpicam-vid` piped through ffmpeg when an audio device is set |
| USB camera (V4L2) | USB webcams | ffmpeg; hardware H.264 (`h264_v4l2m2m`) on Pi 2/3/4, libx264 elsewhere |
| Remote node / RTSP URL | another Pi running the node role, or any RTSP camera | MediaMTX pulls it over RTSP/TCP |
| macOS camera | development on a Mac | ffmpeg avfoundation + VideoToolbox |
| Test pattern | verifying the install | ffmpeg synthetic source |

**Baby monitor** — default camera; noise threshold (1–100, shown as the white tick on the meter);
night-mode video brightness; start in night mode; start muted; noise alert on by default; keep screen awake;
IR light (enable, BCM GPIO pin, active-high).

**Security cameras** — record continuously; retention in days; segment length; grid columns; timestamps.
Playing a recording copies that segment from MediaMTX into `data/cache/` first (Safari needs byte-range
support, which MediaMTX's playback server lacks), so a long segment takes a few seconds to start and
briefly uses that much extra disk; cached copies are removed after an hour.

**Network** — additional hosts MediaMTX advertises for WebRTC (LAN IP, VPN address, hostname); RTSP
access from the LAN (off by default) with the username and password other devices must present.

**Accounts** — add admins/viewers, change roles and passwords. Viewers can only watch.

Saving regenerates `data/mediamtx.yml`; MediaMTX reloads it on its own and restarts the affected streams.

---

## Home Assistant

The hub can expose every camera over RTSP on the LAN, so Home Assistant can show them with its built-in
go2rtc WebRTC support and use them in automations:

* On the hub: **Settings → Network → Allow RTSP access from the LAN**, set a username and password.
* In HA: **Settings → Devices & services → Add integration → Generic Camera**
  Stream source: `rtsp://USER:PASSWORD@<hub-ip>:8554/<camera id>`.
* Nodes can also be added directly (`rtsp://USER:PASSWORD@<node-ip>:8554/cam` with the node's credentials).
* Ideas: switch the IR light from HA (a smart plug or an ESPHome relay) instead of GPIO, send a push
  notification when HA detects sound, show the camera on a wall tablet.

The dedicated monitor site remains the better always-on viewer: dim night mode, audio meter and
wake lock are not things HA's camera card does.

---

## IR illuminator control

Baby monitor mode has an IR light button that drives a GPIO pin on the hub (BCM numbering, default 17).
Wire the pin to a logic-level MOSFET (or a relay module) that switches the illuminator's 12 V (or
5 V) supply; never power LEDs from the GPIO pin itself. Enable it under *Settings → Baby monitor → IR
illuminator*. The app uses `pinctrl` (Raspberry Pi OS Bookworm+) with `raspi-gpio` as a fallback; the
installer adds the service user to the `gpio` group. On a non-Pi host the toggle is simulated so the UI
can be developed.

---

## Logging and troubleshooting

* **Logs page** (admins): tails the web app log (`data/logs/app.N.log`, JSON lines, rotated daily /
  10 MB, 7 kept), the **MediaMTX + camera capture** log, and **browser errors** posted by phones and
  iPads (`window.onerror` → `/api/client-log`). Each has a download button.
* The capture commands (ffmpeg, `rpicam-vid`) print to MediaMTX's stdout, which MediaMTX never writes
  to its own log file. On the Pi that output is in journald, so the installer sets
  `MEDIAMTX_JOURNAL_UNIT=lookout-mediamtx` in `.env` and the Logs page reads
  `journalctl -u lookout-mediamtx` (the service user is added to the `systemd-journal` group). In
  development the page falls back to `data/logs/mediamtx.log`, which holds MediaMTX's own lines only;
  ffmpeg output appears in the `npm run dev:all` terminal.
* `journalctl -u lookout|lookout-mediamtx|caddy` holds everything on the Pi.
* `/healthz` returns `{ "ok": true }` for uptime checks.

Common problems:

| Symptom | Check |
|---|---|
| Camera shows *offline · retrying* | Settings → Stream status. Then Logs → *MediaMTX + camera capture* (or `journalctl -u lookout-mediamtx`): wrong `/dev/video*`, unsupported resolution/format, ALSA device busy, missing camera permission (macOS) |
| Remote node *not ready*, MediaMTX log says *no such host* | You used a `.local` name. Use the node's IP (see [Adding camera nodes](#adding-camera-nodes-extra-pis)) |
| Video but no audio | Ribbon cameras have no mic; set an audio device. `arecord -l` lists ALSA devices. Audio must be Opus; the capture script handles that |
| Connects on LAN but not over VPN | Add the hub's LAN IP to *Additional WebRTC hosts*; make sure UDP/TCP 8189 pass through the tunnel |
| Safari says the certificate is not trusted | Finish both halves of the iOS certificate steps (install *and* enable full trust) |
| `ERR_SSL_PROTOCOL_ERROR` on the plain-HTTP `/ca.crt` port | The browser is forcing HTTPS on that hostname (an old HSTS entry). Use the IP form of the link, or visit the HTTPS site once so the updated header clears it |
| High CPU on the hub | Lower resolution/FPS, or use a node so the hub only forwards. Pi 5 has no hardware encoder |
| Settings page says MediaMTX unreachable | `systemctl status lookout-mediamtx`; the config is `data/mediamtx.yml` |
| Locked out | `npm run cli -- reset-password <user> <newpass>` on the hub |

---

## Security notes

* Everything binds to localhost except Caddy (443/80, or the ports given to the Docker setup script), WebRTC media (8189) and RTSP (8554).
  RTSP accepts LAN connections only when enabled in Settings, and then only with the configured username
  and password; credentials live in `data/settings.json` and `data/mediamtx.yml`, both written mode 0600.
* Passwords are hashed with scrypt; sessions are random 256-bit cookies (HttpOnly, SameSite=Lax,
  Secure over HTTPS, 30-day sliding expiry, persisted so restarts keep you logged in).
* Login is rate limited (10/min per IP). State-changing requests are checked for same-origin
  (`Sec-Fetch-Site` / `Origin`). Pages ship a Content-Security-Policy, no inline scripts.
* Downloads made by the installer (MediaMTX, Node.js) are verified against pinned SHA-256 sums
  (`deploy/versions.env`, nodejs.org `SHASUMS256.txt`); NodeSource is added as a signed apt repository.
* Caddy's CA private key stays private; only the certificate is copied to `/etc/lookout/ca.crt` for `/ca.crt`.
* Camera nodes serve RTSP to the LAN; give each a username and password (`--rtsp-user`/`--rtsp-pass`)
  so only the hub and Home Assistant can read them. The hub stores those credentials in
  `data/settings.json` and `data/mediamtx.yml` (mode 0600).
* Do not port-forward the hub to the internet. Use a VPN (WireGuard, Tailscale) for remote viewing.
* `.env` holds the session secret and is git-ignored; `data/` is git-ignored.

---

## Project layout

```
src/                 hub web app (TypeScript, Fastify)
  server.ts          entry point: writes mediamtx.yml, starts the server
  app.ts             Fastify setup, security headers, error handling
  settings.ts        settings schema (zod) + persistence
  users.ts sessions.ts auth.ts   accounts, sessions, auth plugin (CSRF, roles)
  mediamtx/config.ts generates data/mediamtx.yml from settings
  mediamtx/api.ts    MediaMTX control API + playback client
  recordings.ts      segment cache + byte-range serving for the recordings player
  routes/            pages, login/setup, API, WHEP proxy
  views/             HTML templates
  light.ts           IR illuminator GPIO control
public/              CSS, browser JS (WHEP client, player, grid, settings, logs), PWA manifest, icons
Dockerfile docker-compose.yml   hub in containers (see "Running the hub in Docker")
deploy/
  docker/            MediaMTX image (adds bash), Caddyfile template, setup.sh
  install.sh         Raspberry Pi installer (hub or node)
  fetch-mediamtx.sh  checksum-verified MediaMTX download (shared with scripts/dev.sh)
  update.sh          git pull + rebuild + restart
  detect.sh          board / arch detection
  stream-camera.sh   camera capture → RTSP publish (shared by hub, nodes and dev)
  gen-node-config.sh MediaMTX config for camera nodes
  systemd/ caddy/    service and reverse-proxy templates
scripts/dev.sh       local development runner (hub + MediaMTX)
tests/               vitest unit tests
```

---

## Updating a Pi

```bash
cd ~/lookout && ./deploy/update.sh
```

Pulls from GitHub, rebuilds, restarts services; settings and users in `data/` are untouched. If
`deploy/versions.env` pins a new MediaMTX version, it tells you to re-run the installer.

---

## Roadmap / ideas

* Motion or sound detection on the hub with push notifications (via Home Assistant or ntfy)
* Two-way audio (talk to the baby) through WHIP publish from the phone
* Temperature/humidity sensor on the nursery node
* Real certificates through a DNS challenge for zero-touch iOS setup

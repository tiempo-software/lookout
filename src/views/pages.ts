import { esc, jsonScript, layout } from './layout.js';
import type { Camera, Settings } from '../settings.js';
import type { AuthUser } from '../auth.js';
import type { PlatformInfo } from '../platform.js';

interface Ctx {
  settings: Settings;
  user?: AuthUser;
}

export function loginPage(ctx: Ctx, opts: { error?: string; next?: string; username?: string }): string {
  return layout({
    title: 'Log in',
    settings: ctx.settings,
    current: '/login',
    body: `
<section class="card narrow">
  <h1>${esc(ctx.settings.siteName)}</h1>
  <p class="muted">Sign in to view the cameras.</p>
  ${opts.error ? `<p class="error">${esc(opts.error)}</p>` : ''}
  <form method="post" action="/login" class="stack">
    <input type="hidden" name="next" value="${esc(opts.next ?? '/')}">
    <label>Username <input name="username" autocomplete="username" required autofocus value="${esc(opts.username ?? '')}"></label>
    <label>Password <input name="password" type="password" autocomplete="current-password" required></label>
    <button type="submit" class="primary">Log in</button>
  </form>
</section>`,
  });
}

export function setupPage(ctx: Ctx, opts: { error?: string }): string {
  return layout({
    title: 'First-time setup',
    settings: ctx.settings,
    current: '/setup',
    body: `
<section class="card narrow">
  <h1>Welcome</h1>
  <p>No accounts exist yet. Create the administrator account. You can add viewer accounts later from Settings.</p>
  ${opts.error ? `<p class="error">${esc(opts.error)}</p>` : ''}
  <form method="post" action="/setup" class="stack">
    <label>Site name <input name="siteName" value="${esc(ctx.settings.siteName)}" maxlength="64" required></label>
    <label>Mode
      <select name="mode">
        <option value="baby" ${ctx.settings.mode === 'baby' ? 'selected' : ''}>Baby monitor</option>
        <option value="security" ${ctx.settings.mode === 'security' ? 'selected' : ''}>Security cameras</option>
      </select>
    </label>
    <label>Admin username <input name="username" autocomplete="username" required></label>
    <label>Password (8+ characters) <input name="password" type="password" autocomplete="new-password" minlength="8" required></label>
    <label>Confirm password <input name="password2" type="password" autocomplete="new-password" minlength="8" required></label>
    <button type="submit" class="primary">Create account</button>
  </form>
</section>`,
  });
}

export interface PlayerConfig {
  mode: Settings['mode'];
  cameras: { id: string; name: string }[];
  initial: string;
  baby: Settings['baby'];
  security: Pick<Settings['security'], 'showTimestamps'>;
  lightOn: boolean;
}

/** Single-camera full-screen player. Used for Baby Monitor mode and for a security camera detail view. */
export function playerPage(ctx: Ctx, cfg: PlayerConfig): string {
  const isBaby = cfg.mode === 'baby';
  const cams = cfg.cameras;
  const ir = isBaby && cfg.baby.irLight.enabled;
  return layout({
    title: isBaby ? 'Monitor' : cams.find((c) => c.id === cfg.initial)?.name ?? 'Camera',
    settings: ctx.settings,
    user: ctx.user,
    current: isBaby ? '/monitor' : '/cameras',
    fullscreen: true,
    bodyClass: isBaby && cfg.baby.nightMode ? 'night' : '',
    scripts: ['/js/whep.js', '/js/player.js'],
    body: `
${jsonScript('player-config', cfg)}
<div class="player" id="player">
  <video id="video" autoplay playsinline ${cfg.baby.startMuted || !isBaby ? 'muted' : ''}></video>
  <div class="status" id="status">Connecting…</div>
  <button class="tap-to-unmute hidden" id="tapUnmute" type="button">Tap for sound</button>
  <div class="alert-overlay" id="alertOverlay"></div>

  <div class="controls" id="controls">
    <div class="controls-left">
      <a class="btn icon" href="${isBaby ? '/settings' : '/cameras'}" title="${isBaby ? 'Settings' : 'All cameras'}">${isBaby ? '⚙︎' : '⊞'}</a>
      ${
        cams.length > 1
          ? `<select id="cameraSelect" class="btn" title="Camera">${cams
              .map((c) => `<option value="${esc(c.id)}" ${c.id === cfg.initial ? 'selected' : ''}>${esc(c.name)}</option>`)
              .join('')}</select>`
          : `<span class="cam-name">${esc(cams[0]?.name ?? '')}</span>`
      }
    </div>
    <div class="controls-center">
      <div class="meter" id="meter" title="Audio level"><div class="meter-fill" id="meterFill"></div><div class="meter-threshold" id="meterThreshold"></div></div>
    </div>
    <div class="controls-right">
      <span class="clock" id="clock"></span>
      <button class="btn" id="muteBtn" type="button" title="Mute / unmute">🔇</button>
      ${isBaby ? `<button class="btn" id="nightBtn" type="button" title="Night mode">🌙</button>` : ''}
      ${isBaby ? `<button class="btn" id="alertBtn" type="button" title="Noise alert">🔔</button>` : ''}
      ${ir ? `<button class="btn" id="lightBtn" type="button" title="IR light">💡</button>` : ''}
      <button class="btn" id="fsBtn" type="button" title="Full screen">⛶</button>
    </div>
  </div>
</div>`,
  });
}

export function camerasPage(ctx: Ctx, cameras: Camera[]): string {
  const cols = ctx.settings.security.gridColumns;
  return layout({
    title: 'Cameras',
    settings: ctx.settings,
    user: ctx.user,
    current: '/cameras',
    scripts: ['/js/whep.js', '/js/grid.js'],
    body: `
${jsonScript('grid-config', { cameras: cameras.map((c) => ({ id: c.id, name: c.name })), showTimestamps: ctx.settings.security.showTimestamps })}
${
  cameras.length === 0
    ? `<section class="card"><h1>No cameras yet</h1><p>Add a camera in <a href="/settings">Settings</a>.</p></section>`
    : `<div class="grid" style="--cols:${cols}">
${cameras
  .map(
    (c) => `<a class="tile" href="/camera/${esc(c.id)}" data-camera="${esc(c.id)}">
  <video autoplay muted playsinline></video>
  <div class="tile-label"><span>${esc(c.name)}</span><span class="tile-status">…</span></div>
</a>`,
  )
  .join('\n')}
</div>`
}`,
  });
}

export function recordingsPage(ctx: Ctx, cameras: Camera[]): string {
  return layout({
    title: 'Recordings',
    settings: ctx.settings,
    user: ctx.user,
    current: '/recordings',
    scripts: ['/js/recordings.js'],
    body: `
${jsonScript('rec-config', { cameras: cameras.map((c) => ({ id: c.id, name: c.name })), recording: ctx.settings.security.record })}
<section class="card">
  <h1>Recordings</h1>
  ${
    ctx.settings.security.record
      ? `<p class="muted">Segments are ${ctx.settings.security.segmentMinutes} min long and kept for ${ctx.settings.security.retentionDays} days.</p>`
      : `<p class="warn">Recording is turned off. Enable it in <a href="/settings#security">Settings → Security</a>.</p>`
  }
  <div class="row">
    <label>Camera <select id="recCamera">${cameras.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select></label>
    <label>Day <select id="recDay"></select></label>
  </div>
  <div class="rec-layout">
    <ul class="rec-list" id="recList"><li class="muted">Loading…</li></ul>
    <div class="rec-player"><video id="recVideo" controls playsinline></video><div id="recInfo" class="muted"></div></div>
  </div>
</section>`,
  });
}

export function settingsPage(ctx: Ctx, extra: { users: { username: string; role: string }[]; platform: PlatformInfo; mediamtxRestart: boolean }): string {
  const s = ctx.settings;
  const chk = (b: boolean) => (b ? 'checked' : '');
  return layout({
    title: 'Settings',
    settings: s,
    user: ctx.user,
    current: '/settings',
    scripts: ['/js/settings.js'],
    body: `
${jsonScript('settings-data', { settings: s, platform: extra.platform, users: extra.users })}
<form id="settingsForm" class="settings">
  <div class="settings-head">
    <h1>Settings</h1>
    <div><span id="saveStatus" class="muted"></span> <button type="submit" class="primary">Save &amp; apply</button></div>
  </div>

  <section class="card" id="mode">
    <h2>Mode</h2>
    <div class="mode-cards">
      <label class="mode-card"><input type="radio" name="mode" value="baby" ${s.mode === 'baby' ? 'checked' : ''}>
        <strong>Baby monitor</strong><span>One camera full screen, audio level meter, noise alert, night mode, keep-awake, IR light.</span></label>
      <label class="mode-card"><input type="radio" name="mode" value="security" ${s.mode === 'security' ? 'checked' : ''}>
        <strong>Security cameras</strong><span>Camera grid, recordings with retention, timestamps.</span></label>
    </div>
    <label>Site name <input name="siteName" value="${esc(s.siteName)}" maxlength="64" required></label>
  </section>

  <section class="card" id="cameras">
    <h2>Cameras</h2>
    <p class="muted">Cameras attached to this hub (Pi ribbon camera, USB camera, or this Mac's camera in development) or pulled from another Pi running the node role (RTSP). Saving rewrites the MediaMTX configuration; streams restart within a few seconds.</p>
    <div id="cameraList"></div>
    <button type="button" class="secondary" id="addCamera">+ Add camera</button>
    <template id="cameraTpl">
      <fieldset class="camera">
        <div class="camera-head"><strong class="camera-title">Camera</strong>
          <label class="inline-check"><input type="checkbox" data-f="enabled"> Enabled</label>
          <button type="button" class="link danger" data-remove>Remove</button></div>
        <div class="grid2">
          <label>ID <input data-f="id" pattern="[a-z0-9][a-z0-9_-]{0,31}" required placeholder="nursery"></label>
          <label>Name <input data-f="name" required placeholder="Nursery"></label>
          <label>Source <select data-f="source">
            <option value="pi">Raspberry Pi camera (ribbon)</option>
            <option value="usb">USB camera (V4L2)</option>
            <option value="rtsp">Remote node / RTSP URL</option>
            <option value="mac">macOS camera (development)</option>
            <option value="test">Test pattern (no camera)</option>
          </select></label>
          <label data-for="usb mac">Video device <input data-f="device" placeholder="/dev/video0"></label>
          <label data-for="usb">Input format <select data-f="inputFormat"><option value="mjpeg">MJPEG</option><option value="yuyv422">YUYV (raw)</option><option value="h264">H.264 (camera encodes)</option></select></label>
          <label data-for="rtsp">RTSP URL (use the node's IP, not .local) <input data-f="rtspUrl" placeholder="rtsp://192.168.1.21:8554/cam"></label>
          <label data-for="pi usb mac">Audio device <input data-f="audioDevice" placeholder="hw:1,0 (empty = no audio)"></label>
          <label data-for="pi usb mac">Width <input data-f="width" type="number" min="160" max="1920" step="2"></label>
          <label data-for="pi usb mac">Height <input data-f="height" type="number" min="120" max="1080" step="2"></label>
          <label data-for="pi usb mac">FPS <input data-f="fps" type="number" min="5" max="30"></label>
          <label data-for="pi usb mac">Bitrate (kbps) <input data-f="bitrateKbps" type="number" min="200" max="8000" step="100"></label>
          <label data-for="pi usb mac" class="inline-check"><input type="checkbox" data-f="hflip"> Flip horizontally</label>
          <label data-for="pi usb mac" class="inline-check"><input type="checkbox" data-f="vflip"> Flip vertically</label>
        </div>
        <div class="camera-status muted" data-status></div>
      </fieldset>
    </template>
  </section>

  <section class="card" id="baby">
    <h2>Baby monitor</h2>
    <div class="grid2">
      <label>Default camera <select name="baby.defaultCamera" id="defaultCamera"></select></label>
      <label>Noise threshold (1-100) <input name="baby.noiseThreshold" type="number" min="1" max="100" value="${s.baby.noiseThreshold}"></label>
      <label>Night-mode video brightness <input name="baby.nightBrightness" type="number" min="0.1" max="1" step="0.1" value="${s.baby.nightBrightness}"></label>
      <label class="inline-check"><input type="checkbox" name="baby.nightMode" ${chk(s.baby.nightMode)}> Start in night mode</label>
      <label class="inline-check"><input type="checkbox" name="baby.startMuted" ${chk(s.baby.startMuted)}> Start muted (iOS requires a tap to play sound anyway)</label>
      <label class="inline-check"><input type="checkbox" name="baby.noiseAlert" ${chk(s.baby.noiseAlert)}> Noise alert on by default</label>
      <label class="inline-check"><input type="checkbox" name="baby.keepAwake" ${chk(s.baby.keepAwake)}> Keep the screen awake while watching</label>
    </div>
    <h3>IR illuminator</h3>
    <p class="muted">Drives a GPIO pin (through a MOSFET or relay) to switch an 850 nm IR light. Needs a NoIR camera to be useful.</p>
    <div class="grid2">
      <label class="inline-check"><input type="checkbox" name="baby.irLight.enabled" ${chk(s.baby.irLight.enabled)}> Enable IR light control</label>
      <label>GPIO pin (BCM) <input name="baby.irLight.gpioPin" type="number" min="0" max="27" value="${s.baby.irLight.gpioPin}"></label>
      <label class="inline-check"><input type="checkbox" name="baby.irLight.activeHigh" ${chk(s.baby.irLight.activeHigh)}> Active high (pin HIGH = light on)</label>
    </div>
  </section>

  <section class="card" id="security">
    <h2>Security cameras</h2>
    <div class="grid2">
      <label class="inline-check"><input type="checkbox" name="security.record" ${chk(s.security.record)}> Record continuously (security mode only)</label>
      <label>Keep recordings for (days) <input name="security.retentionDays" type="number" min="1" max="365" value="${s.security.retentionDays}"></label>
      <label>Segment length (minutes) <input name="security.segmentMinutes" type="number" min="1" max="120" value="${s.security.segmentMinutes}"></label>
      <label>Grid columns <input name="security.gridColumns" type="number" min="1" max="4" value="${s.security.gridColumns}"></label>
      <label class="inline-check"><input type="checkbox" name="security.showTimestamps" ${chk(s.security.showTimestamps)}> Show timestamps on tiles</label>
    </div>
  </section>

  <section class="card" id="network">
    <h2>Network</h2>
    <label>Additional WebRTC hosts (one per line). Add this hub's LAN IP and, if you use a VPN, the address phones reach it on.
      <textarea name="network.webrtcAdditionalHosts" rows="3">${esc(s.network.webrtcAdditionalHosts.join('\n'))}</textarea></label>
    <h3>RTSP for Home Assistant / VLC</h3>
    <p class="muted">Off by default. When on, other devices on the LAN can read every camera at <code>rtsp://USER:PASSWORD@hub:8554/&lt;camera id&gt;</code>.</p>
    <div class="grid2">
      <label class="inline-check"><input type="checkbox" name="network.rtsp.lanAccess" ${chk(s.network.rtsp.lanAccess)}> Allow RTSP access from the LAN</label>
      <label>RTSP username <input name="network.rtsp.username" value="${esc(s.network.rtsp.username)}" autocomplete="off"></label>
      <label>RTSP password (8+) <input name="network.rtsp.password" type="password" value="${esc(s.network.rtsp.password)}" autocomplete="new-password"></label>
    </div>
    <p class="muted">Host: ${esc(extra.platform.model)} · ${esc(extra.platform.arch)} · hardware H.264: ${extra.platform.hasHwH264 ? 'yes' : 'no'}</p>
  </section>
</form>

<section class="card" id="status">
  <h2>Stream status</h2>
  <div id="statusTable" class="muted">Loading…</div>
  ${extra.mediamtxRestart ? `<button type="button" class="secondary" id="restartMtx">Restart MediaMTX</button>` : ''}
</section>

<section class="card" id="account">
  <h2>Accounts</h2>
  <table class="table" id="usersTable"><thead><tr><th>User</th><th>Role</th><th></th></tr></thead><tbody></tbody></table>
  <h3>Add user</h3>
  <form id="addUserForm" class="row">
    <input name="username" placeholder="username" required autocomplete="off">
    <input name="password" type="password" placeholder="password (8+)" minlength="8" required autocomplete="new-password">
    <select name="role"><option value="viewer">Viewer</option><option value="admin">Admin</option></select>
    <button type="submit" class="secondary">Add</button>
  </form>
  <h3>Change my password</h3>
  <form id="passwordForm" class="row">
    <input name="current" type="password" placeholder="current password" required autocomplete="current-password">
    <input name="password" type="password" placeholder="new password (8+)" minlength="8" required autocomplete="new-password">
    <button type="submit" class="secondary">Change</button>
  </form>
</section>`,
  });
}

export function logsPage(ctx: Ctx): string {
  return layout({
    title: 'Logs',
    settings: ctx.settings,
    user: ctx.user,
    current: '/logs',
    scripts: ['/js/logs.js'],
    body: `
<section class="card logs">
  <div class="settings-head">
    <h1>Logs</h1>
    <div class="row">
      <select id="logSource">
        <option value="app">Web app (app.log)</option>
        <option value="mediamtx">MediaMTX + camera capture (ffmpeg / rpicam)</option>
        <option value="browser">Browser errors (phones / iPad)</option>
      </select>
      <label class="inline-check"><input type="checkbox" id="logFollow" checked> Auto-refresh</label>
      <a class="secondary btn-link" id="logDownload" href="/api/logs/download?source=app">Download</a>
    </div>
  </div>
  <pre id="logOutput" class="log-output">Loading…</pre>
</section>`,
  });
}

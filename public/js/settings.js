(function () {
  const data = JSON.parse(document.getElementById('settings-data').textContent);
  let settings = data.settings;
  const form = document.getElementById('settingsForm');
  const camList = document.getElementById('cameraList');
  const tpl = document.getElementById('cameraTpl');
  const saveStatus = document.getElementById('saveStatus');
  const defaultCamera = document.getElementById('defaultCamera');

  const isMac = data.platform.os === 'darwin';
  const CAMERA_DEFAULTS = { id: '', name: '', enabled: true, source: data.platform.isRaspberryPi ? 'pi' : isMac ? 'mac' : 'usb', device: isMac ? '0' : '/dev/video0', audioDevice: isMac ? '1' : '', inputFormat: 'mjpeg', width: 1280, height: 720, fps: 25, bitrateKbps: 2000, rtspUrl: '', rtspUsername: '', rtspPassword: '', hflip: false, vflip: false };

  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function note(text, bad) { saveStatus.textContent = text; saveStatus.className = bad ? 'error' : 'muted'; }

  function renderCameras() {
    camList.innerHTML = '';
    settings.cameras.forEach((cam, idx) => {
      const node = tpl.content.firstElementChild.cloneNode(true);
      node.dataset.index = idx;
      node.querySelectorAll('[data-f]').forEach((el) => {
        const f = el.dataset.f;
        if (el.type === 'checkbox') el.checked = !!cam[f]; else el.value = cam[f] ?? '';
        el.addEventListener('input', () => {
          cam[f] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) : el.value;
          if (f === 'source') applySourceVisibility(node, cam.source);
          if (f === 'name' || f === 'id') { node.querySelector('.camera-title').textContent = cam.name || cam.id || 'Camera'; refreshDefaultCamera(); }
        });
      });
      node.querySelector('.camera-title').textContent = cam.name || cam.id || 'Camera';
      node.querySelector('[data-remove]').addEventListener('click', () => { settings.cameras.splice(idx, 1); renderCameras(); });
      applySourceVisibility(node, cam.source);
      camList.appendChild(node);
    });
    refreshDefaultCamera();
    refreshStatus();
  }
  function applySourceVisibility(node, source) {
    node.querySelectorAll('[data-for]').forEach((el) => {
      el.style.display = el.dataset.for.split(' ').includes(source) ? '' : 'none';
    });
    const audio = node.querySelector('[data-f="audioDevice"]');
    audio.placeholder = source === 'mac' ? 'avfoundation audio index, e.g. 1 (empty = none)' : source === 'pi' ? 'USB mic, e.g. plughw:1,0 (empty = video only)' : 'hw:1,0 (empty = no audio)';
    const dev = node.querySelector('[data-f="device"]');
    dev.placeholder = source === 'mac' ? 'avfoundation video index, e.g. 0' : '/dev/video0';
  }
  function refreshDefaultCamera() {
    const cur = settings.baby.defaultCamera;
    defaultCamera.innerHTML = settings.cameras.map((c) => '<option value="' + esc(c.id) + '"' + (c.id === cur ? ' selected' : '') + '>' + esc(c.name || c.id) + '</option>').join('');
  }
  document.getElementById('addCamera').addEventListener('click', () => {
    const n = settings.cameras.length + 1;
    settings.cameras.push(Object.assign({}, CAMERA_DEFAULTS, { id: 'cam' + n, name: 'Camera ' + n }));
    renderCameras();
    camList.lastElementChild.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });

  function collect() {
    const fd = new FormData(form);
    const out = JSON.parse(JSON.stringify(settings));
    out.mode = fd.get('mode');
    out.siteName = fd.get('siteName');
    out.baby.defaultCamera = fd.get('baby.defaultCamera') || '';
    out.baby.noiseThreshold = Number(fd.get('baby.noiseThreshold'));
    out.baby.nightBrightness = Number(fd.get('baby.nightBrightness'));
    out.baby.nightMode = fd.has('baby.nightMode');
    out.baby.startMuted = fd.has('baby.startMuted');
    out.baby.noiseAlert = fd.has('baby.noiseAlert');
    out.baby.keepAwake = fd.has('baby.keepAwake');
    out.baby.irLight = { enabled: fd.has('baby.irLight.enabled'), gpioPin: Number(fd.get('baby.irLight.gpioPin')), activeHigh: fd.has('baby.irLight.activeHigh') };
    out.security.record = fd.has('security.record');
    out.security.retentionDays = Number(fd.get('security.retentionDays'));
    out.security.segmentMinutes = Number(fd.get('security.segmentMinutes'));
    out.security.gridColumns = Number(fd.get('security.gridColumns'));
    out.security.showTimestamps = fd.has('security.showTimestamps');
    out.network.webrtcAdditionalHosts = String(fd.get('network.webrtcAdditionalHosts') || '').split('\n').map((s) => s.trim()).filter(Boolean);
    out.network.rtsp = { lanAccess: fd.has('network.rtsp.lanAccess'), username: fd.get('network.rtsp.username') || '', password: fd.get('network.rtsp.password') || '' };
    return out;
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    note('Saving…');
    try {
      const res = await fetch('/api/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(collect()) });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || 'failed');
      settings = j.settings;
      note('Saved. Streams restart in a few seconds.');
      document.body.dataset.mode = settings.mode;
      setTimeout(() => location.reload(), 1200);
    } catch (err) { note(err.message, true); }
  });

  // ---- status ----
  const statusTable = document.getElementById('statusTable');
  function fmtBytes(b) { if (b > 1e9) return (b / 1e9).toFixed(2) + ' GB'; if (b > 1e6) return (b / 1e6).toFixed(1) + ' MB'; if (b > 1e3) return (b / 1e3).toFixed(0) + ' kB'; return b + ' B'; }
  async function refreshStatus() {
    try {
      const res = await fetch('/api/status');
      const j = await res.json();
      if (!j.mediamtx) { statusTable.innerHTML = '<span class="error">The streaming service (MediaMTX) is not running. See Logs.</span>'; return; }
      statusTable.innerHTML = '<table class="table"><thead><tr><th>Camera</th><th>Source</th><th>State</th><th>Tracks</th><th>Viewers</th><th>Received</th></tr></thead><tbody>' +
        j.cameras.map((c) => '<tr><td>' + esc(c.name) + ' <span class="muted">(' + esc(c.id) + ')</span></td><td>' + esc(c.source) + '</td><td><span class="status-dot ' + (c.ready ? 'ok' : c.enabled ? 'bad' : '') + '"></span>' + (c.enabled ? (c.ready ? 'live' : 'not ready') : 'disabled') + '</td><td>' + esc(c.tracks.join(', ') || '—') + '</td><td>' + c.readers + '</td><td>' + fmtBytes(c.bytesReceived) + '</td></tr>').join('') +
        '</tbody></table>';
      document.querySelectorAll('fieldset.camera').forEach((node) => {
        const cam = settings.cameras[node.dataset.index]; const st = j.cameras.find((c) => c.id === (cam && cam.id));
        node.querySelector('[data-status]').textContent = st ? (st.ready ? 'Live · ' + st.tracks.join(' + ') : (st.enabled ? 'Not streaming yet (see Logs)' : 'Disabled')) : 'Unsaved';
      });
    } catch (err) { statusTable.textContent = 'Status unavailable: ' + err.message; }
  }
  setInterval(() => { if (document.visibilityState === 'visible') refreshStatus(); }, 5000);

  const restartBtn = document.getElementById('restartMtx');
  if (restartBtn) restartBtn.addEventListener('click', async () => {
    restartBtn.disabled = true;
    const res = await fetch('/api/mediamtx/restart', { method: 'POST' });
    const j = await res.json().catch(() => ({}));
    restartBtn.disabled = false;
    note(res.ok ? 'MediaMTX restarted.' : (j.error || 'Restart failed'), !res.ok);
  });

  // ---- users ----
  const usersBody = document.querySelector('#usersTable tbody');
  function renderUsers(users) {
    usersBody.innerHTML = users.map((u) => '<tr><td>' + esc(u.username) + '</td><td>' + esc(u.role) + '</td><td class="row">' +
      '<button type="button" class="link" data-role="' + esc(u.username) + '" data-to="' + (u.role === 'admin' ? 'viewer' : 'admin') + '">Make ' + (u.role === 'admin' ? 'viewer' : 'admin') + '</button>' +
      '<button type="button" class="link" data-pw="' + esc(u.username) + '">Set password</button>' +
      '<button type="button" class="link danger" data-del="' + esc(u.username) + '">Delete</button></td></tr>').join('');
  }
  renderUsers(data.users);
  async function userApi(method, path, body) {
    const res = await fetch(path, { method, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const j = await res.json();
    if (!res.ok) throw new Error(j.error || 'failed');
    if (j.users) renderUsers(j.users);
    return j;
  }
  usersBody.addEventListener('click', async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    try {
      if (b.dataset.role) await userApi('POST', '/api/users/' + encodeURIComponent(b.dataset.role), { role: b.dataset.to });
      else if (b.dataset.pw) { const pw = prompt('New password for ' + b.dataset.pw + ' (8+ characters):'); if (pw) await userApi('POST', '/api/users/' + encodeURIComponent(b.dataset.pw), { password: pw }); }
      else if (b.dataset.del) { if (confirm('Delete user ' + b.dataset.del + '?')) await userApi('DELETE', '/api/users/' + encodeURIComponent(b.dataset.del)); }
      note('Users updated.');
    } catch (err) { note(err.message, true); }
  });
  document.getElementById('addUserForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try { await userApi('POST', '/api/users', { username: fd.get('username'), password: fd.get('password'), role: fd.get('role') }); e.target.reset(); note('User added.'); }
    catch (err) { note(err.message, true); }
  });
  document.getElementById('passwordForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try { await userApi('POST', '/api/me/password', { current: fd.get('current'), password: fd.get('password') }); e.target.reset(); note('Password changed.'); }
    catch (err) { note(err.message, true); }
  });

  renderCameras();
})();

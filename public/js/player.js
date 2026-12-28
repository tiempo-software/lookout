(function () {
  const cfg = JSON.parse(document.getElementById('player-config').textContent);
  const $ = (id) => document.getElementById(id);
  const video = $('video'), statusEl = $('status'), controls = $('controls'), tapUnmute = $('tapUnmute');
  const meterFill = $('meterFill'), meterThreshold = $('meterThreshold'), alertOverlay = $('alertOverlay');
  const muteBtn = $('muteBtn'), nightBtn = $('nightBtn'), alertBtn = $('alertBtn'), lightBtn = $('lightBtn'), fsBtn = $('fsBtn');
  const camSelect = $('cameraSelect');
  const isBaby = cfg.mode === 'baby';

  let cameraId = cfg.initial;
  let player = null;
  let audioCtx = null, analyser = null, meterRaf = 0;
  let alertEnabled = isBaby && cfg.baby.noiseAlert;
  let alertActive = false, alertSince = 0, lastBeep = 0;
  let threshold = cfg.baby.noiseThreshold;
  let nightOn = document.body.classList.contains('night');
  let lightOn = !!cfg.lightOn;
  let wakeLock = null;

  document.documentElement.style.setProperty('--night-brightness', String(cfg.baby.nightBrightness));
  meterThreshold.style.left = threshold + '%';

  // ---- status / controls auto-hide ----
  let hideTimer;
  function showControls() {
    controls.classList.remove('hidden-soft');
    statusEl.classList.remove('hidden-soft');
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      controls.classList.add('hidden-soft');
      if (!statusEl.classList.contains('bad')) statusEl.classList.add('hidden-soft');
    }, 4000);
  }
  ['pointermove', 'pointerdown', 'touchstart', 'keydown'].forEach((ev) => document.addEventListener(ev, showControls, { passive: true }));
  showControls();

  function setStatus(text, bad) {
    statusEl.textContent = text;
    statusEl.classList.toggle('bad', !!bad);
    if (bad) statusEl.classList.remove('hidden-soft');
    else showControls();
  }

  // ---- connect ----
  function connect() {
    if (player) player.stop();
    stopMeter();
    player = new WhepPlayer(video, '/api/stream/' + encodeURIComponent(cameraId) + '/whep', {
      onStatus: setStatus,
      onTrack: (stream, track) => { if (track.kind === 'audio') startMeter(stream); },
    });
    player.start();
  }
  if (!cameraId) setStatus('No camera configured', true); else connect();

  if (camSelect) camSelect.addEventListener('change', () => {
    cameraId = camSelect.value;
    history.replaceState(null, '', isBaby ? '/monitor?camera=' + encodeURIComponent(cameraId) : '/camera/' + encodeURIComponent(cameraId));
    connect();
  });

  // ---- audio: mute + level meter + noise alert ----
  function updateMuteUi() {
    muteBtn.classList.toggle('muted', video.muted);
    muteBtn.classList.toggle('on', !video.muted);
    tapUnmute.classList.toggle('hidden', !video.muted || !isBaby);
  }
  function unmute() {
    video.muted = false;
    video.volume = 1;
    video.play().catch(() => {});
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
    updateMuteUi();
  }
  muteBtn.addEventListener('click', () => { if (video.muted) unmute(); else { video.muted = true; updateMuteUi(); } });
  tapUnmute.addEventListener('click', unmute);
  updateMuteUi();

  function startMeter(stream) {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      const src = audioCtx.createMediaStreamSource(stream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      src.connect(analyser);
      // Safari needs the graph to be connected to a destination to run; a muted gain keeps it silent.
      const gain = audioCtx.createGain(); gain.gain.value = 0; analyser.connect(gain); gain.connect(audioCtx.destination);
      const buf = new Float32Array(analyser.fftSize);
      const tick = () => {
        analyser.getFloatTimeDomainData(buf);
        let sum = 0; for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
        const rms = Math.sqrt(sum / buf.length);
        const level = Math.min(100, Math.round(Math.sqrt(rms) * 100)); // perceptual-ish scale
        meterFill.style.width = level + '%';
        checkAlert(level);
        meterRaf = requestAnimationFrame(tick);
      };
      tick();
      if (audioCtx.state === 'suspended') document.addEventListener('pointerdown', () => audioCtx.resume(), { once: true });
    } catch (err) {
      if (window.clientLog) clientLog('warn', 'audio meter unavailable: ' + err.message);
    }
  }
  function stopMeter() {
    cancelAnimationFrame(meterRaf);
    meterFill.style.width = '0%';
  }
  function checkAlert(level) {
    if (!alertEnabled) { if (alertActive) { alertActive = false; alertOverlay.classList.remove('active'); } return; }
    const now = performance.now();
    if (level >= threshold) {
      if (!alertSince) alertSince = now;
      if (now - alertSince > 400 && !alertActive) {
        alertActive = true;
        alertOverlay.classList.add('active');
        if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
      }
      if (alertActive && video.muted && now - lastBeep > 3000) { beep(); lastBeep = now; }
    } else {
      alertSince = 0;
      if (alertActive && level < threshold * 0.6) { alertActive = false; alertOverlay.classList.remove('active'); }
    }
  }
  function beep() {
    try {
      if (!audioCtx) return;
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.frequency.value = 880; g.gain.value = 0.15;
      o.connect(g); g.connect(audioCtx.destination);
      o.start(); o.stop(audioCtx.currentTime + 0.25);
    } catch (e) { /* ignore */ }
  }
  if (alertBtn) {
    const paint = () => alertBtn.classList.toggle('on', alertEnabled);
    alertBtn.addEventListener('click', () => { alertEnabled = !alertEnabled; paint(); });
    paint();
  }

  // ---- night mode ----
  if (nightBtn) {
    const paint = () => { document.body.classList.toggle('night', nightOn); nightBtn.classList.toggle('on', nightOn); };
    nightBtn.addEventListener('click', () => { nightOn = !nightOn; paint(); });
    paint();
  }

  // ---- IR light ----
  if (lightBtn) {
    const paint = () => lightBtn.classList.toggle('on', lightOn);
    lightBtn.addEventListener('click', async () => {
      lightBtn.disabled = true;
      try {
        const res = await fetch('/api/light', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on: !lightOn }) });
        const j = await res.json();
        if (!res.ok) throw new Error(j.error || 'failed');
        lightOn = j.on; paint();
      } catch (err) { setStatus('IR light: ' + err.message, true); }
      lightBtn.disabled = false;
    });
    paint();
  }

  // ---- full screen ----
  fsBtn.addEventListener('click', () => {
    const el = document.documentElement;
    if (document.fullscreenElement) document.exitFullscreen();
    else if (el.requestFullscreen) el.requestFullscreen().catch(() => {});
    else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen(); // iPhone Safari: video-only fullscreen
  });

  // ---- clock ----
  const clock = $('clock');
  setInterval(() => { clock.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }, 1000);

  // ---- keep awake ----
  async function requestWakeLock() {
    if (!(isBaby && cfg.baby.keepAwake) || !('wakeLock' in navigator)) return;
    try { wakeLock = await navigator.wakeLock.request('screen'); } catch (e) { /* denied, e.g. low battery */ }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { requestWakeLock(); if (player) player.start(); }
    else if (player) player.stop();
  });
  requestWakeLock();
  window.addEventListener('pagehide', () => { if (player) player.stop(); });
})();

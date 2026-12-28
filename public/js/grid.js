(function () {
  const cfg = JSON.parse(document.getElementById('grid-config').textContent);
  const players = [];
  document.querySelectorAll('.tile[data-camera]').forEach((tile) => {
    const id = tile.dataset.camera;
    const video = tile.querySelector('video');
    const statusEl = tile.querySelector('.tile-status');
    const p = new WhepPlayer(video, '/api/stream/' + encodeURIComponent(id) + '/whep', {
      onStatus: (text, bad) => { statusEl.textContent = text; statusEl.style.color = bad ? '#ff8a80' : '#ccc'; },
      onConnected: () => { if (cfg.showTimestamps) tick(); },
    });
    const tick = () => { statusEl.textContent = new Date().toLocaleTimeString(); if (p.pc && p.pc.connectionState === 'connected') setTimeout(tick, 1000); };
    p.start();
    players.push(p);
  });
  document.addEventListener('visibilitychange', () => {
    players.forEach((p) => (document.visibilityState === 'visible' ? p.start() : p.stop()));
  });
  window.addEventListener('pagehide', () => players.forEach((p) => p.stop()));
})();

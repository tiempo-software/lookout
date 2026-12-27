(function () {
  const cfg = JSON.parse(document.getElementById('rec-config').textContent);
  const camSel = document.getElementById('recCamera'), daySel = document.getElementById('recDay');
  const list = document.getElementById('recList'), video = document.getElementById('recVideo'), info = document.getElementById('recInfo');
  let segments = [];

  function dayKey(iso) { const d = new Date(iso); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function fmtDur(s) { s = Math.round(s); return Math.floor(s / 60) + 'm ' + (s % 60) + 's'; }

  async function load() {
    list.innerHTML = '<li class="muted">Loading…</li>';
    try {
      const res = await fetch('/api/recordings/' + encodeURIComponent(camSel.value));
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || 'failed');
      segments = j.segments.sort((a, b) => (a.start < b.start ? 1 : -1));
    } catch (err) { list.innerHTML = '<li class="error">' + err.message + '</li>'; return; }
    const days = [...new Set(segments.map((s) => dayKey(s.start)))];
    daySel.innerHTML = days.map((d) => '<option value="' + d + '">' + d + '</option>').join('') || '<option value="">—</option>';
    render();
  }
  function render() {
    const day = daySel.value;
    const items = segments.filter((s) => dayKey(s.start) === day);
    if (!items.length) { list.innerHTML = '<li class="muted">No recordings' + (cfg.recording ? ' yet' : '') + '.</li>'; return; }
    list.innerHTML = items.map((s, i) => '<li data-i="' + i + '">' + new Date(s.start).toLocaleTimeString() + ' <span class="muted">· ' + fmtDur(s.duration) + '</span></li>').join('');
    list.querySelectorAll('li').forEach((li) => li.addEventListener('click', () => play(items[li.dataset.i], li)));
  }
  function play(seg, li) {
    list.querySelectorAll('li').forEach((x) => x.classList.remove('active'));
    li.classList.add('active');
    const q = new URLSearchParams({ start: seg.start, duration: String(Math.ceil(seg.duration)) });
    video.src = '/api/recordings/' + encodeURIComponent(camSel.value) + '/media?' + q.toString();
    video.play().catch(() => {});
    info.textContent = new Date(seg.start).toLocaleString() + ' · ' + fmtDur(seg.duration);
  }
  camSel.addEventListener('change', load);
  daySel.addEventListener('change', render);
  if (cfg.cameras.length) load(); else list.innerHTML = '<li class="muted">No cameras configured.</li>';
})();

(function () {
  const src = document.getElementById('logSource'), follow = document.getElementById('logFollow');
  const out = document.getElementById('logOutput'), dl = document.getElementById('logDownload');
  const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

  function renderAppLine(line) {
    try {
      const j = JSON.parse(line);
      const t = j.time ? new Date(j.time).toLocaleTimeString() : '';
      const rest = Object.assign({}, j); delete rest.time; delete rest.level; delete rest.msg; delete rest.component;
      const extra = Object.keys(rest).length ? ' ' + JSON.stringify(rest) : '';
      return '<span class="lvl-' + j.level + '">' + esc(t) + ' [' + esc(j.component || 'app') + '] ' + esc(j.msg || '') + esc(extra) + '</span>';
    } catch (e) { return esc(line); }
  }
  async function refresh() {
    const source = src.value;
    dl.href = '/api/logs/download?source=' + source;
    dl.style.visibility = source === 'browser' ? 'hidden' : 'visible';
    try {
      const res = await fetch('/api/logs?source=' + source + '&lines=400');
      const j = await res.json();
      if (!res.ok) throw new Error(j.error || 'failed');
      const atBottom = out.scrollHeight - out.scrollTop - out.clientHeight < 40;
      if (source === 'browser') {
        out.innerHTML = j.entries.length
          ? j.entries.map((e) => '<span class="lvl-50">' + esc(new Date(e.ts).toLocaleString()) + ' ' + esc(e.level) + ' ' + esc(e.message) + '\n   ' + esc(e.url || '') + '\n   ' + esc(e.ua || '') + (e.stack ? '\n' + esc(e.stack) : '') + '</span>').join('\n')
          : '<span class="muted">No browser errors reported.</span>';
      } else if (source === 'app') {
        out.innerHTML = j.text ? j.text.split('\n').map(renderAppLine).join('\n') : '<span class="muted">Empty.</span>';
      } else {
        out.textContent = j.text || 'Empty (is MediaMTX running with the generated config?)';
      }
      if (atBottom || first) out.scrollTop = out.scrollHeight;
      first = false;
    } catch (err) { out.textContent = 'Failed to load logs: ' + err.message; }
  }
  let first = true;
  src.addEventListener('change', () => { first = true; refresh(); });
  refresh();
  setInterval(() => { if (follow.checked && document.visibilityState === 'visible') refresh(); }, 3000);
})();

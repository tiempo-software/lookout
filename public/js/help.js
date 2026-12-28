(function () {
  const tabs = Array.from(document.querySelectorAll('[data-tab]'));
  const panels = Array.from(document.querySelectorAll('[data-panel]'));
  function show(id) {
    tabs.forEach((t) => t.setAttribute('aria-selected', String(t.dataset.tab === id)));
    panels.forEach((p) => { p.hidden = p.dataset.panel !== id; });
    try { localStorage.setItem('help-tab', id); } catch (e) { /* private mode */ }
  }
  tabs.forEach((t) => t.addEventListener('click', () => show(t.dataset.tab)));
  const ua = navigator.userAgent;
  const guess = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ? 'ios'
    : /Android/.test(ua) ? 'android'
    : /Windows/.test(ua) ? 'windows'
    : /Mac/.test(ua) ? 'macos'
    : 'linux';
  let saved = null;
  try { saved = localStorage.getItem('help-tab'); } catch (e) { /* ignore */ }
  show(tabs.some((t) => t.dataset.tab === saved) ? saved : guess);
})();

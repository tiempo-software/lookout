// Ships browser errors to the hub so they show up on the Logs page (handy for iPads with no dev tools).
(function () {
  var sent = 0;
  function post(level, message, stack) {
    if (sent++ > 30) return;
    try {
      navigator.sendBeacon
        ? navigator.sendBeacon('/api/client-log', new Blob([JSON.stringify({ level: level, message: message, stack: stack, url: location.href })], { type: 'application/json' }))
        : fetch('/api/client-log', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ level: level, message: message, stack: stack, url: location.href }), keepalive: true });
    } catch (e) { /* ignore */ }
  }
  window.addEventListener('error', function (e) {
    post('error', e.message || String(e), e.error && e.error.stack);
  });
  window.addEventListener('unhandledrejection', function (e) {
    var r = e.reason || {};
    post('error', 'Unhandled rejection: ' + (r.message || String(r)), r.stack);
  });
  window.clientLog = function (level, message, extra) {
    post(level, message, extra ? JSON.stringify(extra) : undefined);
  };
})();

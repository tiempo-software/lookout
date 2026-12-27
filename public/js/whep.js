/**
 * Minimal WHEP (WebRTC-HTTP egress) client talking to the hub's authenticated proxy.
 * Usage:
 *   const p = new WhepPlayer(videoEl, '/api/stream/<id>/whep', { onStatus(text, bad) {}, onTrack(stream) {} });
 *   p.start(); p.stop();
 */
(function () {
  class WhepPlayer {
    constructor(video, endpoint, hooks) {
      this.video = video;
      this.endpoint = endpoint;
      this.hooks = hooks || {};
      this.pc = null;
      this.sessionUrl = null;
      this.stopped = false;
      this.retryMs = 1000;
      this.queuedCandidates = [];
      this.offerData = null;
      this.restartTimer = null;
      this.stream = null;
    }

    status(text, bad) {
      if (this.hooks.onStatus) this.hooks.onStatus(text, !!bad);
    }

    async start() {
      this.stopped = false;
      clearTimeout(this.restartTimer);
      await this.connect();
    }

    async connect() {
      if (this.stopped) return;
      this.status('Connecting…');
      const pc = new RTCPeerConnection({ iceServers: [], bundlePolicy: 'max-bundle' });
      this.pc = pc;
      this.stream = new MediaStream();
      pc.addTransceiver('video', { direction: 'recvonly' });
      pc.addTransceiver('audio', { direction: 'recvonly' });

      pc.ontrack = (ev) => {
        this.stream.addTrack(ev.track);
        if (this.video.srcObject !== this.stream) this.video.srcObject = this.stream;
        if (this.hooks.onTrack) this.hooks.onTrack(this.stream, ev.track);
        this.video.play().catch(() => {});
      };
      pc.onicecandidate = (ev) => {
        if (!ev.candidate) return;
        if (this.sessionUrl) this.sendCandidates([ev.candidate]);
        else this.queuedCandidates.push(ev.candidate);
      };
      pc.onconnectionstatechange = () => {
        const st = pc.connectionState;
        if (st === 'connected') {
          this.retryMs = 1000;
          this.status('Live');
          if (this.hooks.onConnected) this.hooks.onConnected();
        } else if (st === 'failed' || st === 'disconnected' || st === 'closed') {
          if (!this.stopped && pc === this.pc) this.scheduleRestart('Connection ' + st);
        }
      };

      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        this.offerData = parseOffer(offer.sdp);
        const res = await fetch(this.endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/sdp' },
          body: offer.sdp,
        });
        if (res.status === 401) {
          location.href = '/login?next=' + encodeURIComponent(location.pathname + location.search);
          return;
        }
        if (!res.ok) {
          let msg = 'HTTP ' + res.status;
          try { const j = await res.json(); if (j.error) msg = j.error; } catch (e) { /* not json */ }
          throw new Error(res.status === 503 ? 'Camera offline' : msg);
        }
        const loc = res.headers.get('location');
        this.sessionUrl = loc ? new URL(loc, location.href).toString() : null;
        const answer = await res.text();
        if (pc !== this.pc) return; // stopped meanwhile
        await pc.setRemoteDescription({ type: 'answer', sdp: answer });
        if (this.queuedCandidates.length) {
          const q = this.queuedCandidates; this.queuedCandidates = [];
          this.sendCandidates(q);
        }
      } catch (err) {
        if (pc === this.pc && !this.stopped) this.scheduleRestart(err.message || String(err));
      }
    }

    sendCandidates(cands) {
      if (!this.sessionUrl || !this.offerData) return;
      let frag = 'a=ice-ufrag:' + this.offerData.ufrag + '\r\n' + 'a=ice-pwd:' + this.offerData.pwd + '\r\n';
      const byMid = {};
      for (const c of cands) {
        const idx = c.sdpMLineIndex != null ? c.sdpMLineIndex : 0;
        (byMid[idx] = byMid[idx] || []).push(c);
      }
      for (const idx of Object.keys(byMid)) {
        frag += 'm=' + this.offerData.medias[idx] + '\r\n' + 'a=mid:' + (byMid[idx][0].sdpMid != null ? byMid[idx][0].sdpMid : idx) + '\r\n';
        for (const c of byMid[idx]) frag += 'a=' + c.candidate + '\r\n';
      }
      fetch(this.sessionUrl, { method: 'PATCH', headers: { 'content-type': 'application/trickle-ice-sdpfrag' }, body: frag }).catch(() => {});
    }

    scheduleRestart(reason) {
      this.teardown();
      if (this.stopped) return;
      this.status(reason + ' · retrying', true);
      clearTimeout(this.restartTimer);
      this.restartTimer = setTimeout(() => this.connect(), this.retryMs);
      this.retryMs = Math.min(this.retryMs * 2, 10000);
    }

    teardown() {
      const pc = this.pc;
      this.pc = null;
      if (pc) { try { pc.close(); } catch (e) { /* ignore */ } }
      if (this.sessionUrl) {
        const url = this.sessionUrl;
        this.sessionUrl = null;
        fetch(url, { method: 'DELETE', keepalive: true }).catch(() => {});
      }
      this.queuedCandidates = [];
    }

    stop() {
      this.stopped = true;
      clearTimeout(this.restartTimer);
      this.teardown();
    }
  }

  function parseOffer(sdp) {
    const out = { ufrag: '', pwd: '', medias: [] };
    for (const line of sdp.split('\r\n')) {
      if (line.startsWith('m=')) out.medias.push(line.slice(2));
      else if (line.startsWith('a=ice-ufrag:') && !out.ufrag) out.ufrag = line.slice(12);
      else if (line.startsWith('a=ice-pwd:') && !out.pwd) out.pwd = line.slice(10);
    }
    return out;
  }

  window.WhepPlayer = WhepPlayer;
})();

import type { FastifyInstance } from 'fastify';
import { requireAuth } from '../auth.js';
import { config } from '../config.js';
import { findCamera } from '../settings.js';
import { logger } from '../logger.js';

const log = logger.child({ component: 'whep' });

/** Last path segment of a WHEP Location header, whatever form MediaMTX returns it in. */
export function sessionSecretFromLocation(location: string | null): string | undefined {
  if (!location) return undefined;
  const clean = location.split('?')[0].replace(/\/+$/, '');
  const seg = clean.split('/').pop();
  return seg && /^[A-Za-z0-9_-]+$/.test(seg) ? seg : undefined;
}

/**
 * Authenticated proxy for WebRTC (WHEP) signaling to MediaMTX, which is bound to localhost.
 *   POST   /api/stream/:id/whep            -> POST   {mediamtx}/:id/whep
 *   PATCH  /api/stream/:id/whep/:secret    -> PATCH  {mediamtx}/:id/whep/:secret   (trickle ICE)
 *   DELETE /api/stream/:id/whep/:secret    -> DELETE {mediamtx}/:id/whep/:secret
 * Media itself flows directly between browser and MediaMTX over UDP/TCP 8189 (DTLS-SRTP encrypted).
 */
export default async function streamRoutes(app: FastifyInstance) {
  app.addContentTypeParser(['application/sdp', 'application/trickle-ice-sdpfrag'], { parseAs: 'string' }, (_req, body, done) =>
    done(null, body),
  );

  app.post<{ Params: { id: string }; Body: string }>('/api/stream/:id/whep', { preHandler: requireAuth }, async (req, reply) => {
    const cam = findCamera(req.params.id);
    if (!cam || !cam.enabled) return reply.code(404).send({ error: 'unknown camera' });
    const upstream = `${config.mediamtxWebrtc}/${encodeURIComponent(cam.id)}/whep`;
    let res: Response;
    try {
      res = await fetch(upstream, {
        method: 'POST',
        headers: { 'content-type': 'application/sdp' },
        body: typeof req.body === 'string' ? req.body : '',
        signal: AbortSignal.timeout(10_000),
      });
    } catch (err) {
      log.error({ err, camera: cam.id }, 'MediaMTX unreachable');
      return reply.code(502).send({ error: 'stream server unreachable' });
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      log.warn({ camera: cam.id, status: res.status, text: text.slice(0, 200) }, 'WHEP offer rejected');
      return reply.code(res.status === 404 ? 503 : res.status).send({ error: text || 'stream not ready' });
    }
    const secret = sessionSecretFromLocation(res.headers.get('location'));
    const answer = await res.text();
    reply.code(201).type('application/sdp');
    if (secret) reply.header('location', `/api/stream/${cam.id}/whep/${secret}`);
    const etag = res.headers.get('etag');
    if (etag) reply.header('etag', etag);
    log.debug({ camera: cam.id, user: req.user?.username, ip: req.ip }, 'WHEP session created');
    return reply.send(answer);
  });

  const forward = async (method: 'PATCH' | 'DELETE', id: string, secret: string, body: string | undefined) => {
    if (!/^[A-Za-z0-9_-]+$/.test(secret)) return { status: 400, text: 'bad session' };
    const url = `${config.mediamtxWebrtc}/${encodeURIComponent(id)}/whep/${secret}`;
    const res = await fetch(url, {
      method,
      headers: body !== undefined ? { 'content-type': 'application/trickle-ice-sdpfrag' } : {},
      body,
      signal: AbortSignal.timeout(10_000),
    });
    return { status: res.status, text: await res.text().catch(() => '') };
  };

  app.patch<{ Params: { id: string; secret: string }; Body: string }>(
    '/api/stream/:id/whep/:secret',
    { preHandler: requireAuth },
    async (req, reply) => {
      const cam = findCamera(req.params.id);
      if (!cam) return reply.code(404).send({ error: 'unknown camera' });
      const r = await forward('PATCH', cam.id, req.params.secret, typeof req.body === 'string' ? req.body : '');
      return reply.code(r.status).send(r.text);
    },
  );

  app.delete<{ Params: { id: string; secret: string } }>('/api/stream/:id/whep/:secret', { preHandler: requireAuth }, async (req, reply) => {
    const cam = findCamera(req.params.id);
    if (!cam) return reply.code(404).send({ error: 'unknown camera' });
    const r = await forward('DELETE', cam.id, req.params.secret, undefined);
    return reply.code(r.status).send(r.text);
  });
}

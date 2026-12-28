import type { FastifyInstance } from 'fastify';
import { requireAdmin, requireAuth } from '../auth.js';
import { enabledCameras, findCamera, getSettings } from '../settings.js';
import { camerasPage, helpPage, logsPage, playerPage, recordingsPage, settingsPage } from '../views/pages.js';
import { listUsers } from '../users.js';
import { platform } from '../platform.js';
import { config } from '../config.js';
import { lightState } from '../light.js';
import { hasUsers } from '../users.js';

export default async function pageRoutes(app: FastifyInstance) {
  app.get('/', async (req, reply) => {
    if (!hasUsers()) return reply.redirect('/setup');
    if (!req.user) return reply.redirect('/login');
    return reply.redirect(getSettings().mode === 'baby' ? '/monitor' : '/cameras');
  });

  app.get<{ Querystring: { camera?: string } }>('/monitor', { preHandler: requireAuth }, async (req, reply) => {
    const s = getSettings();
    const cams = enabledCameras(s);
    const initial = cams.find((c) => c.id === req.query.camera)?.id ?? (cams.find((c) => c.id === s.baby.defaultCamera)?.id || cams[0]?.id || '');
    return reply.type('text/html').send(
      playerPage(
        { settings: s, user: req.user },
        {
          mode: 'baby',
          cameras: cams.map((c) => ({ id: c.id, name: c.name })),
          initial,
          baby: s.baby,
          security: { showTimestamps: s.security.showTimestamps },
          lightOn: lightState(),
        },
      ),
    );
  });

  app.get('/cameras', { preHandler: requireAuth }, async (req, reply) => {
    const s = getSettings();
    return reply.type('text/html').send(camerasPage({ settings: s, user: req.user }, enabledCameras(s)));
  });

  app.get<{ Params: { id: string } }>('/camera/:id', { preHandler: requireAuth }, async (req, reply) => {
    const s = getSettings();
    const cam = findCamera(req.params.id, s);
    if (!cam || !cam.enabled) return reply.code(404).type('text/html').send('<h1>Camera not found</h1><a href="/">Back</a>');
    const cams = enabledCameras(s);
    return reply.type('text/html').send(
      playerPage(
        { settings: s, user: req.user },
        {
          mode: 'security',
          cameras: cams.map((c) => ({ id: c.id, name: c.name })),
          initial: cam.id,
          baby: s.baby,
          security: { showTimestamps: s.security.showTimestamps },
          lightOn: lightState(),
        },
      ),
    );
  });

  app.get('/recordings', { preHandler: requireAuth }, async (req, reply) => {
    const s = getSettings();
    return reply.type('text/html').send(recordingsPage({ settings: s, user: req.user }, enabledCameras(s)));
  });

  app.get('/settings', { preHandler: requireAdmin }, async (req, reply) => {
    const s = getSettings();
    return reply.type('text/html').send(
      settingsPage(
        { settings: s, user: req.user },
        { users: listUsers(), platform: platform(), mediamtxRestart: Boolean(config.mediamtxRestartCmd) },
      ),
    );
  });

  // No login needed: a device that does not trust the certificate yet is exactly the one that needs this page.
  app.get('/help', async (req, reply) => {
    // Behind Caddy the Host header is what the visitor typed, so req.host carries the port when the
    // site is not on 443 (Docker --https-port); req.hostname never has one.
    const caCertUrl = config.caCertUrl || `http://${req.hostname}/ca.crt`;
    return reply.type('text/html').send(helpPage({ settings: getSettings(), user: req.user }, { caCertUrl, siteUrl: `https://${req.host}/` }));
  });

  app.get('/logs', { preHandler: requireAdmin }, async (req, reply) => {
    return reply.type('text/html').send(logsPage({ settings: getSettings(), user: req.user }));
  });
}

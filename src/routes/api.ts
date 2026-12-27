import fs from 'node:fs';
import path from 'node:path';
import { exec } from 'node:child_process';
import type { FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { requireAdmin, requireAuth } from '../auth.js';
import { config } from '../config.js';
import { MEDIAMTX_LOG_FILE, currentAppLogFile, getClientLogs, logger, pushClientLog } from '../logger.js';
import { listPaths, listRecordings, recordingUrl } from '../mediamtx/api.js';
import { writeMediamtxConfig } from '../mediamtx/config.js';
import { lightState, setLight } from '../light.js';
import { platform } from '../platform.js';
import { enabledCameras, findCamera, getSettings, saveSettings } from '../settings.js';
import { createUser, deleteUser, getUser, listUsers, setPassword, setRole, verifyPassword, type Role } from '../users.js';
import { destroyUserSessions } from '../sessions.js';

const log = logger.child({ component: 'api' });

/** Read the last `lines` lines of a file without loading all of it. */
export function tailFile(file: string, lines: number, maxBytes = 512 * 1024): string {
  if (!fs.existsSync(file)) return '';
  const size = fs.statSync(file).size;
  const start = Math.max(0, size - maxBytes);
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    const text = buf.toString('utf8');
    const arr = text.split('\n');
    if (arr[arr.length - 1] === '') arr.pop();
    return arr.slice(-lines).join('\n');
  } finally {
    fs.closeSync(fd);
  }
}

function errorMessage(err: unknown): string {
  if (err instanceof ZodError) {
    return err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
  }
  return (err as Error).message ?? String(err);
}

export default async function apiRoutes(app: FastifyInstance) {
  app.get('/healthz', async () => ({ ok: true, uptime: process.uptime() }));

  // Caddy's local root certificate, for installing on iPhones/iPads. Public information, no auth needed.
  app.get('/ca.crt', async (_req, reply) => {
    if (!config.caddyRootCert || !fs.existsSync(config.caddyRootCert)) return reply.code(404).send('No local CA configured');
    reply.header('content-disposition', 'attachment; filename="baby-monitor-ca.crt"');
    return reply.type('application/x-x509-ca-cert').send(fs.readFileSync(config.caddyRootCert));
  });

  app.get('/api/me', { preHandler: requireAuth }, async (req) => ({ username: req.user!.username, role: req.user!.role }));

  app.get('/api/status', { preHandler: requireAuth }, async () => {
    const s = getSettings();
    let paths: Awaited<ReturnType<typeof listPaths>> = [];
    let mediamtx = true;
    try {
      paths = await listPaths();
    } catch {
      mediamtx = false;
    }
    return {
      mediamtx,
      platform: platform(),
      light: lightState(),
      cameras: s.cameras.map((c) => {
        const p = paths.find((x) => x.name === c.id);
        return {
          id: c.id,
          name: c.name,
          enabled: c.enabled,
          source: c.source,
          ready: p?.ready ?? false,
          tracks: p?.tracks ?? [],
          readers: p?.readers ?? 0,
          bytesReceived: p?.bytesReceived ?? 0,
          readyTime: p?.readyTime ?? null,
        };
      }),
    };
  });

  app.get('/api/settings', { preHandler: requireAdmin }, async () => getSettings());

  app.post('/api/settings', { preHandler: requireAdmin }, async (req, reply) => {
    try {
      const saved = saveSettings(req.body);
      writeMediamtxConfig(saved);
      log.info({ user: req.user?.username, mode: saved.mode, cameras: saved.cameras.length }, 'settings saved');
      return { ok: true, settings: saved };
    } catch (err) {
      log.warn({ err: errorMessage(err) }, 'settings rejected');
      return reply.code(400).send({ error: errorMessage(err) });
    }
  });

  app.post('/api/mediamtx/restart', { preHandler: requireAdmin }, async (req, reply) => {
    if (!config.mediamtxRestartCmd) return reply.code(400).send({ error: 'MEDIAMTX_RESTART_CMD is not configured' });
    writeMediamtxConfig(getSettings());
    return new Promise((resolve) => {
      exec(config.mediamtxRestartCmd, { timeout: 15_000 }, (err, _stdout, stderr) => {
        if (err) {
          log.error({ err, stderr }, 'mediamtx restart failed');
          resolve(reply.code(500).send({ error: stderr || err.message }));
        } else {
          log.info({ user: req.user?.username }, 'mediamtx restarted');
          resolve({ ok: true });
        }
      });
    });
  });

  app.post<{ Body: { on?: boolean } }>('/api/light', { preHandler: requireAuth }, async (req, reply) => {
    try {
      const on = typeof req.body?.on === 'boolean' ? req.body.on : !lightState();
      return { on: await setLight(on) };
    } catch (err) {
      return reply.code(400).send({ error: errorMessage(err) });
    }
  });

  // ---- recordings (security mode) ----
  app.get<{ Params: { id: string } }>('/api/recordings/:id', { preHandler: requireAuth }, async (req, reply) => {
    const cam = findCamera(req.params.id);
    if (!cam) return reply.code(404).send({ error: 'unknown camera' });
    try {
      return { segments: await listRecordings(cam.id) };
    } catch (err) {
      return reply.code(502).send({ error: errorMessage(err) });
    }
  });

  app.get<{ Params: { id: string }; Querystring: { start?: string; duration?: string } }>(
    '/api/recordings/:id/media',
    { preHandler: requireAuth },
    async (req, reply) => {
      const cam = findCamera(req.params.id);
      if (!cam) return reply.code(404).send({ error: 'unknown camera' });
      const start = req.query.start ?? '';
      const duration = Number(req.query.duration);
      if (!/^\d{4}-\d{2}-\d{2}T[\d:.+\-Z]+$/.test(start) || !(duration > 0)) return reply.code(400).send({ error: 'bad range' });
      const res = await fetch(recordingUrl(cam.id, start, duration), { signal: AbortSignal.timeout(30_000) });
      if (!res.ok || !res.body) return reply.code(res.status).send({ error: 'segment not available' });
      reply.header('content-type', res.headers.get('content-type') ?? 'video/mp4');
      reply.header('cache-control', 'private, max-age=3600');
      return reply.send(res.body);
    },
  );

  // ---- logs ----
  app.post<{ Body: Record<string, unknown> }>(
    '/api/client-log',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req) => {
      const b = req.body ?? {};
      pushClientLog({
        ts: new Date().toISOString(),
        level: String(b.level ?? 'error').slice(0, 10),
        message: String(b.message ?? '').slice(0, 1000),
        stack: b.stack ? String(b.stack).slice(0, 4000) : undefined,
        url: b.url ? String(b.url).slice(0, 300) : undefined,
        ua: (req.headers['user-agent'] ?? '').slice(0, 200),
        ip: req.ip,
      });
      return { ok: true };
    },
  );

  const logFile = (source: string): string | undefined =>
    source === 'app' ? currentAppLogFile() : source === 'mediamtx' ? MEDIAMTX_LOG_FILE : undefined;

  app.get<{ Querystring: { source?: string; lines?: string } }>('/api/logs', { preHandler: requireAdmin }, async (req, reply) => {
    const source = req.query.source ?? 'app';
    const lines = Math.min(Math.max(Number(req.query.lines) || 300, 10), 2000);
    if (source === 'browser') {
      return { source, entries: getClientLogs() };
    }
    if (source !== 'app' && source !== 'mediamtx') return reply.code(400).send({ error: 'unknown source' });
    const file = logFile(source);
    return { source, file, text: file ? tailFile(file, lines) : '' };
  });

  app.get<{ Querystring: { source?: string } }>('/api/logs/download', { preHandler: requireAdmin }, async (req, reply) => {
    const file = logFile(req.query.source ?? 'app');
    if (!file || !fs.existsSync(file)) return reply.code(404).send('no log file');
    reply.header('content-disposition', `attachment; filename="${path.basename(file)}"`);
    return reply.type('text/plain').send(fs.createReadStream(file));
  });

  // ---- users ----
  app.get('/api/users', { preHandler: requireAdmin }, async () => ({ users: listUsers() }));

  app.post<{ Body: { username?: string; password?: string; role?: Role } }>('/api/users', { preHandler: requireAdmin }, async (req, reply) => {
    try {
      const role: Role = req.body?.role === 'admin' ? 'admin' : 'viewer';
      const u = createUser(req.body?.username ?? '', req.body?.password ?? '', role);
      log.info({ by: req.user?.username, username: u.username, role }, 'user created');
      return { ok: true, users: listUsers() };
    } catch (err) {
      return reply.code(400).send({ error: errorMessage(err) });
    }
  });

  app.post<{ Params: { username: string }; Body: { role?: Role; password?: string } }>(
    '/api/users/:username',
    { preHandler: requireAdmin },
    async (req, reply) => {
      try {
        if (req.body?.role) setRole(req.params.username, req.body.role === 'admin' ? 'admin' : 'viewer');
        if (req.body?.password) {
          setPassword(req.params.username, req.body.password);
          destroyUserSessions(req.params.username);
        }
        log.info({ by: req.user?.username, username: req.params.username }, 'user updated');
        return { ok: true, users: listUsers() };
      } catch (err) {
        return reply.code(400).send({ error: errorMessage(err) });
      }
    },
  );

  app.delete<{ Params: { username: string } }>('/api/users/:username', { preHandler: requireAdmin }, async (req, reply) => {
    try {
      if (req.params.username === req.user?.username) throw new Error('You cannot delete your own account');
      deleteUser(req.params.username);
      destroyUserSessions(req.params.username);
      log.info({ by: req.user?.username, username: req.params.username }, 'user deleted');
      return { ok: true, users: listUsers() };
    } catch (err) {
      return reply.code(400).send({ error: errorMessage(err) });
    }
  });

  app.post<{ Body: { current?: string; password?: string } }>('/api/me/password', { preHandler: requireAuth }, async (req, reply) => {
    const me = getUser(req.user!.username);
    if (!me || !verifyPassword(req.body?.current ?? '', me.passwordHash)) {
      return reply.code(400).send({ error: 'Current password is wrong' });
    }
    try {
      setPassword(me.username, req.body?.password ?? '');
      log.info({ username: me.username }, 'password changed');
      return { ok: true };
    } catch (err) {
      return reply.code(400).send({ error: errorMessage(err) });
    }
  });

  // enabled camera list for clients
  app.get('/api/cameras', { preHandler: requireAuth }, async () => ({
    cameras: enabledCameras().map((c) => ({ id: c.id, name: c.name })),
  }));
}

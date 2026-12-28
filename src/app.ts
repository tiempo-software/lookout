import path from 'node:path';
import Fastify, { type FastifyError } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyFormbody from '@fastify/formbody';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { REPO_ROOT, config } from './config.js';
import { logger } from './logger.js';
import authPlugin from './auth.js';
import authRoutes from './routes/auth-routes.js';
import pageRoutes from './routes/pages.js';
import streamRoutes from './routes/stream.js';
import apiRoutes from './routes/api.js';
import { getSettings } from './settings.js';

export async function buildApp() {
  const app = Fastify({
    loggerInstance: logger.child({ component: 'http' }),
    disableRequestLogging: true,
    trustProxy: config.trustProxy,
    bodyLimit: 1024 * 1024,
  });

  app.addHook('onResponse', async (req, reply) => {
    if (req.url.startsWith('/api/stream/') || req.url.startsWith('/css/') || req.url.startsWith('/js/')) return;
    if (reply.statusCode >= 400 || req.method !== 'GET') {
      app.log.info({ method: req.method, url: req.url, status: reply.statusCode, ms: Math.round(reply.elapsedTime), ip: req.ip }, 'request');
    }
  });

  app.addHook('onSend', async (req, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('x-frame-options', 'DENY');
    reply.header('referrer-policy', 'same-origin');
    reply.header('permissions-policy', 'camera=(), microphone=(), geolocation=()');
    if (reply.getHeader('content-type')?.toString().includes('text/html')) {
      reply.header(
        'content-security-policy',
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      );
      reply.header('cache-control', 'no-store');
    }
  });

  await app.register(fastifyCookie, { secret: config.sessionSecret || undefined });
  await app.register(fastifyFormbody);
  await app.register(fastifyRateLimit, { global: false });
  await app.register(fastifyStatic, {
    root: path.join(REPO_ROOT, 'public'),
    prefix: '/',
    cacheControl: true,
    maxAge: config.isProduction ? '1h' : 0,
    decorateReply: false,
    wildcard: false,
    index: false,
  });
  // Explicit static routes for the PWA files so their paths stay stable
  await app.register(authPlugin);
  await app.register(authRoutes);
  await app.register(pageRoutes);
  await app.register(streamRoutes);
  await app.register(apiRoutes);

  app.setNotFoundHandler(async (req, reply) => {
    if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'not found' });
    return reply.code(404).type('text/html').send(`<h1>404</h1><p>No such page.</p><a href="/">Home</a>`);
  });

  app.setErrorHandler((err: FastifyError, req, reply) => {
    const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    if (status >= 500) app.log.error({ err, url: req.url, method: req.method }, 'unhandled error');
    if (req.url.startsWith('/api/')) return reply.code(status).send({ error: status >= 500 ? 'internal error' : err.message });
    return reply.code(status).type('text/html').send(`<h1>${status}</h1><p>${status >= 500 ? 'Something went wrong. Check Logs.' : err.message}</p><a href="/">Home</a>`);
  });

  // make sure settings are loaded (throws on a corrupt file, which is what we want at boot)
  getSettings();
  return app;
}

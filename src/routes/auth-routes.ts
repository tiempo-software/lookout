import type { FastifyInstance } from 'fastify';
import { SESSION_COOKIE, cookieOptions } from '../auth.js';
import { createSession, destroySession } from '../sessions.js';
import { authenticate, createUser, hasUsers } from '../users.js';
import { getSettings, saveSettings } from '../settings.js';
import { loginPage, setupPage } from '../views/pages.js';
import { logger } from '../logger.js';

const log = logger.child({ component: 'auth' });

/** Only same-origin absolute paths. Browsers turn "/\\host" into "//host", so backslashes are rejected too. */
export function safeNext(next: unknown): string {
  if (typeof next !== 'string' || !next.startsWith('/') || next.startsWith('//') || next.includes('\\')) return '/';
  if (/[\u0000-\u001f]/.test(next)) return '/';
  return next;
}

let setupInProgress = false;

export default async function authRoutes(app: FastifyInstance) {
  // First-run wizard
  app.get('/setup', async (req, reply) => {
    if (hasUsers()) return reply.redirect('/login');
    return reply.type('text/html').send(setupPage({ settings: getSettings() }, {}));
  });

  app.post<{ Body: Record<string, string> }>('/setup', async (req, reply) => {
    if (hasUsers() || setupInProgress) return reply.code(403).send('Setup already completed');
    setupInProgress = true;
    const b = req.body ?? {};
    const render = (error: string) => reply.code(400).type('text/html').send(setupPage({ settings: getSettings() }, { error }));
    if (b.password !== b.password2) return render('Passwords do not match');
    try {
      const s = getSettings();
      saveSettings({ ...s, siteName: b.siteName || s.siteName, mode: b.mode === 'security' ? 'security' : 'baby' });
      const user = createUser(b.username ?? '', b.password ?? '', 'admin');
      const session = createSession(user.username, req.headers['user-agent'] ?? '');
      reply.setCookie(SESSION_COOKIE, session.id, cookieOptions(req));
      log.info({ username: user.username }, 'admin account created via setup');
      return reply.redirect('/settings');
    } catch (err) {
      return render((err as Error).message);
    } finally {
      setupInProgress = false;
    }
  });

  app.get<{ Querystring: { next?: string } }>('/login', async (req, reply) => {
    if (!hasUsers()) return reply.redirect('/setup');
    if (req.user) return reply.redirect(safeNext(req.query.next));
    return reply.type('text/html').send(loginPage({ settings: getSettings() }, { next: safeNext(req.query.next) }));
  });

  app.post<{ Body: Record<string, string> }>(
    '/login',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const b = req.body ?? {};
      const user = authenticate(b.username ?? '', b.password ?? '');
      if (!user) {
        // Deliberately no username: people sometimes type a password into that field.
        log.warn({ ip: req.ip }, 'failed login');
        return reply
          .code(401)
          .type('text/html')
          .send(loginPage({ settings: getSettings() }, { error: 'Wrong username or password', next: safeNext(b.next), username: b.username }));
      }
      const session = createSession(user.username, req.headers['user-agent'] ?? '');
      reply.setCookie(SESSION_COOKIE, session.id, cookieOptions(req));
      log.info({ username: user.username, ip: req.ip }, 'login');
      return reply.redirect(safeNext(b.next));
    },
  );

  app.post('/logout', async (req, reply) => {
    destroySession(req.cookies[SESSION_COOKIE]);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return reply.redirect('/login');
  });
}

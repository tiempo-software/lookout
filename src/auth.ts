import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { getSession, type Session } from './sessions.js';
import { getUser, type Role } from './users.js';

export const SESSION_COOKIE = 'bm_session';

export interface AuthUser {
  username: string;
  role: Role;
  session: Session;
}

declare module 'fastify' {
  interface FastifyRequest {
    user?: AuthUser;
    isSecure(): boolean;
  }
}

export function cookieOptions(req: FastifyRequest) {
  return {
    path: '/',
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: req.isSecure(),
    maxAge: 30 * 24 * 60 * 60,
  };
}

function wantsJson(req: FastifyRequest): boolean {
  return req.url.startsWith('/api/') || (req.headers.accept ?? '').includes('application/json');
}

export const requireAuth = async (req: FastifyRequest, reply: FastifyReply) => {
  if (req.user) return;
  if (wantsJson(req)) return reply.code(401).send({ error: 'login required' });
  const next = encodeURIComponent(req.url);
  return reply.redirect(`/login?next=${next}`);
};

export const requireAdmin = async (req: FastifyRequest, reply: FastifyReply) => {
  if (!req.user) return requireAuth(req, reply);
  if (req.user.role !== 'admin') {
    if (wantsJson(req)) return reply.code(403).send({ error: 'admin only' });
    return reply.code(403).type('text/html').send('<h1>403</h1><p>Admins only.</p><a href="/">Back</a>');
  }
};

export default fp(async function authPlugin(app: FastifyInstance) {
  app.decorateRequest('isSecure', function (this: FastifyRequest) {
    const proto = (this.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0].trim();
    return proto === 'https' || this.protocol === 'https';
  });

  app.addHook('onRequest', async (req) => {
    const sid = req.cookies[SESSION_COOKIE];
    const session = getSession(sid);
    if (!session) return;
    const user = getUser(session.username);
    if (!user) return;
    req.user = { username: user.username, role: user.role, session };
  });

  // CSRF: state-changing requests must come from our own origin.
  app.addHook('onRequest', async (req, reply) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return;
    const site = req.headers['sec-fetch-site'];
    if (site && site !== 'same-origin' && site !== 'none') {
      return reply.code(403).send({ error: 'cross-site request blocked' });
    }
    const origin = req.headers.origin;
    if (origin) {
      let host = '';
      try {
        host = new URL(origin).host;
      } catch {
        return reply.code(403).send({ error: 'bad origin' });
      }
      const expected = (req.headers['x-forwarded-host'] as string | undefined) ?? req.headers.host ?? '';
      if (host !== expected) return reply.code(403).send({ error: 'origin mismatch' });
    }
  });
});

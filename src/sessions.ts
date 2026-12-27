import fs from 'node:fs';
import crypto from 'node:crypto';
import { config } from './config.js';

export interface Session {
  id: string;
  username: string;
  createdAt: number;
  lastSeen: number;
  ua: string;
}

const TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days, sliding
const sessions = new Map<string, Session>();
let loaded = false;
let saveTimer: NodeJS.Timeout | undefined;

function load(): void {
  if (loaded) return;
  loaded = true;
  if (!fs.existsSync(config.sessionsFile)) return;
  try {
    const arr = JSON.parse(fs.readFileSync(config.sessionsFile, 'utf8')) as Session[];
    const now = Date.now();
    for (const s of arr) if (now - s.lastSeen < TTL_MS) sessions.set(s.id, s);
  } catch {
    /* ignore corrupt file */
  }
}

function scheduleSave(): void {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = undefined;
    try {
      fs.mkdirSync(config.dataDir, { recursive: true });
      const tmp = config.sessionsFile + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify([...sessions.values()]), { mode: 0o600 });
      fs.renameSync(tmp, config.sessionsFile);
    } catch {
      /* best effort */
    }
  }, 500);
}

export function createSession(username: string, ua: string): Session {
  load();
  const s: Session = {
    id: crypto.randomBytes(32).toString('base64url'),
    username,
    createdAt: Date.now(),
    lastSeen: Date.now(),
    ua: ua.slice(0, 200),
  };
  sessions.set(s.id, s);
  scheduleSave();
  return s;
}

export function getSession(id: string | undefined): Session | undefined {
  if (!id) return undefined;
  load();
  const s = sessions.get(id);
  if (!s) return undefined;
  const now = Date.now();
  if (now - s.lastSeen > TTL_MS) {
    sessions.delete(id);
    scheduleSave();
    return undefined;
  }
  if (now - s.lastSeen > 60_000) {
    s.lastSeen = now;
    scheduleSave();
  }
  return s;
}

export function destroySession(id: string | undefined): void {
  if (!id) return;
  load();
  if (sessions.delete(id)) scheduleSave();
}

export function destroyUserSessions(username: string): void {
  load();
  for (const [id, s] of sessions) if (s.username === username) sessions.delete(id);
  scheduleSave();
}

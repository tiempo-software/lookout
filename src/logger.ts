import fs from 'node:fs';
import path from 'node:path';
import pino, { type Logger } from 'pino';
import { config, ensureDataDirs } from './config.js';

ensureDataDirs();

/** pino-roll numbers its files (app.1.log, app.2.log, …); see currentAppLogFile() for the live one. */
export const APP_LOG_BASE = path.join(config.logsDir, 'app');
export const MEDIAMTX_LOG_FILE = path.join(config.logsDir, 'mediamtx.log');

/** The app log file currently being written (newest app.N.log). */
export function currentAppLogFile(): string | undefined {
  let best: { file: string; mtime: number } | undefined;
  for (const name of fs.readdirSync(config.logsDir)) {
    if (!/^app(\.\d+)?\.log$/.test(name)) continue;
    const file = path.join(config.logsDir, name);
    const mtime = fs.statSync(file).mtimeMs;
    if (!best || mtime > best.mtime) best = { file, mtime };
  }
  return best?.file;
}

/**
 * MediaMTX never rotates its own log file. Where it writes one (development, Docker), keep it bounded:
 * once it passes maxBytes, keep only the last keepBytes. MediaMTX opens the file with O_APPEND, so
 * truncating in place is safe: its next write lands at the new end.
 */
export function capLogFile(file: string, maxBytes = 20 * 1024 * 1024, keepBytes = 2 * 1024 * 1024): boolean {
  let size: number;
  try {
    size = fs.statSync(file).size;
  } catch {
    return false;
  }
  if (size <= maxBytes) return false;
  let fd: number;
  try {
    fd = fs.openSync(file, 'r+');
  } catch {
    return false; // not ours to write (different uid): leave it alone
  }
  try {
    const tail = Buffer.alloc(keepBytes);
    const n = fs.readSync(fd, tail, 0, keepBytes, size - keepBytes);
    const firstNewline = tail.indexOf(10);
    const chunk = tail.subarray(firstNewline >= 0 ? firstNewline + 1 : 0, n);
    fs.ftruncateSync(fd, 0);
    fs.writeSync(fd, chunk, 0, chunk.length, 0);
  } finally {
    fs.closeSync(fd);
  }
  return true;
}

const targets: pino.TransportTargetOptions[] = [
  {
    target: 'pino-roll',
    level: 'trace',
    options: {
      file: APP_LOG_BASE,
      extension: '.log',
      frequency: 'daily',
      size: '10m',
      limit: { count: 7 },
      mkdir: true,
      symlink: false,
    },
  },
];

if (config.logPretty) {
  targets.push({
    target: 'pino-pretty',
    level: 'trace',
    options: { colorize: true, translateTime: 'SYS:HH:MM:ss', ignore: 'pid,hostname' },
  });
} else {
  targets.push({ target: 'pino/file', level: 'trace', options: { destination: 1 } });
}

export const logger: Logger = pino(
  { level: config.logLevel, base: undefined },
  pino.transport({ targets }),
);

/**
 * In-memory ring buffer of browser-side log entries (posted by public/js/client-log.js),
 * so iPad / iPhone errors are visible on the Logs page without a cable.
 */
export interface ClientLogEntry {
  ts: string;
  level: string;
  message: string;
  stack?: string;
  url?: string;
  ua?: string;
  ip?: string;
}

const clientLogs: ClientLogEntry[] = [];
const CLIENT_LOG_MAX = 300;

export function pushClientLog(entry: ClientLogEntry): void {
  clientLogs.push(entry);
  if (clientLogs.length > CLIENT_LOG_MAX) clientLogs.splice(0, clientLogs.length - CLIENT_LOG_MAX);
  logger.child({ component: 'browser' }).info(entry, 'client log');
}

export function getClientLogs(): ClientLogEntry[] {
  return clientLogs.slice().reverse();
}

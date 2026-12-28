import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

// Repository root = one level above src/ (or dist/)
const here = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(here, '..');

function loadDotEnv(): void {
  const file = path.join(REPO_ROOT, '.env');
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, 'utf8').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = val;
  }
}
loadDotEnv();

function env(name: string, fallback: string): string {
  const v = process.env[name];
  return v === undefined || v === '' ? fallback : v;
}

const dataDirRaw = env('DATA_DIR', 'data');
export const DATA_DIR = path.isAbsolute(dataDirRaw) ? dataDirRaw : path.join(REPO_ROOT, dataDirRaw);

export const config = {
  port: Number(env('PORT', '3000')),
  host: env('HOST', '127.0.0.1'),
  sessionSecret: env('SESSION_SECRET', ''),
  /** Reverse proxies whose X-Forwarded-* headers are believed (comma-separated IPs/CIDRs). */
  trustProxy: env('TRUST_PROXY', '127.0.0.1').split(',').map((s) => s.trim()).filter(Boolean),
  dataDir: DATA_DIR,
  logsDir: path.join(DATA_DIR, 'logs'),
  recordingsDir: path.join(DATA_DIR, 'recordings'),
  settingsFile: path.join(DATA_DIR, 'settings.json'),
  usersFile: path.join(DATA_DIR, 'users.json'),
  sessionsFile: path.join(DATA_DIR, 'sessions.json'),
  mediamtxConfigFile: path.join(DATA_DIR, 'mediamtx.yml'),
  mediamtxApi: env('MEDIAMTX_API', 'http://127.0.0.1:9997'),
  mediamtxWebrtc: env('MEDIAMTX_WEBRTC', 'http://127.0.0.1:8889'),
  mediamtxPlayback: env('MEDIAMTX_PLAYBACK', 'http://127.0.0.1:9996'),
  mediamtxRtspPort: Number(env('MEDIAMTX_RTSP_PORT', '8554')),
  mediamtxRestartCmd: env('MEDIAMTX_RESTART_CMD', ''),
  /** systemd unit whose journal holds the MediaMTX + capture output (Pi installs). Empty = read the log file. */
  mediamtxJournalUnit: /^[A-Za-z0-9_.@:-]+$/.test(env('MEDIAMTX_JOURNAL_UNIT', '')) ? env('MEDIAMTX_JOURNAL_UNIT', '') : '',
  caddyRootCert: env('CADDY_ROOT_CERT', ''),
  /** Plain-HTTP URL where Caddy's root certificate can be downloaded (shown on the Help page). Empty = http://<host>/ca.crt */
  caCertUrl: env('CA_CERT_URL', ''),
  logLevel: env('LOG_LEVEL', 'info'),
  logPretty: env('LOG_PRETTY', '') === '1',
  streamScript: path.join(REPO_ROOT, 'deploy', 'stream-camera.sh'),
  isProduction: env('NODE_ENV', '') === 'production',
};

export function ensureDataDirs(): void {
  for (const d of [config.dataDir, config.logsDir, config.recordingsDir]) {
    fs.mkdirSync(d, { recursive: true });
  }
}

import { config, ensureDataDirs } from './config.js';
import { MEDIAMTX_LOG_FILE, capLogFile, logger } from './logger.js';
import { buildApp } from './app.js';
import { getSettings, onSettingsChange } from './settings.js';
import { writeMediamtxConfig } from './mediamtx/config.js';
import { platform } from './platform.js';

async function main() {
  ensureDataDirs();
  if (!config.sessionSecret || config.sessionSecret === 'change-me') {
    logger.warn('SESSION_SECRET is not set; cookies are still random but set one in .env (openssl rand -hex 32)');
  }

  // Generate MediaMTX config before listening so the mediamtx service can start right after us.
  const settings = getSettings();
  writeMediamtxConfig(settings);
  onSettingsChange((s) => writeMediamtxConfig(s));

  // Without journald (Docker, development) MediaMTX writes an unrotated log file: keep it bounded.
  if (!config.mediamtxJournalUnit) {
    const cap = () => {
      if (capLogFile(MEDIAMTX_LOG_FILE)) logger.info({ file: MEDIAMTX_LOG_FILE }, 'trimmed MediaMTX log');
    };
    cap();
    setInterval(cap, 60 * 60 * 1000).unref();
  }

  const app = await buildApp();
  await app.listen({ port: config.port, host: config.host });
  logger.info(
    { port: config.port, host: config.host, mode: settings.mode, cameras: settings.cameras.length, platform: platform().model, dataDir: config.dataDir },
    'lookout hub started',
  );

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'shutting down');
    await app.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  logger.fatal({ err }, 'failed to start');
  // give pino's transport a moment to flush
  setTimeout(() => process.exit(1), 300);
});

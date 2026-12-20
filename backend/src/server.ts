import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { Logger } from './logger.js';

const config = loadConfig();
const logger = new Logger(config.logLevel);

if (config.usingEphemeralSecrets) {
  logger.warn('using_ephemeral_secrets', {
    hint: 'JWT_SECRET or PLAYBACK_SIGNING_SECRET not set; generated temporary in-memory keys for development.',
  });
}

const app = createApp(config, logger);

const server = app.listen(config.port, config.host, () => {
  logger.info('server_started', {
    host: config.host,
    port: config.port,
    env: config.nodeEnv,
    allowedOriginsCount: config.allowedOrigins.length,
    allowedMediaHostsCount: config.allowedMediaHosts.length,
    firebaseAuthEnabled: Boolean(config.firebaseProjectId),
  });
});

function shutdown(signal: string): void {
  logger.info('server_shutting_down', { signal });
  server.close(() => {
    logger.info('server_stopped');
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

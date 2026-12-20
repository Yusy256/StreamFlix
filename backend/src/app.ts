import express from 'express';
import type { AppConfig } from './config.js';
import type { Logger } from './logger.js';
import {
  corsAllowlistMiddleware,
  createRateLimiter,
  errorHandler,
  notFoundHandler,
  requestIdMiddleware,
  requestLoggerMiddleware,
  securityHeadersMiddleware,
} from './middleware/security.js';
import { createAuthRouter } from './routes/auth.js';
import { createMediaRouter } from './routes/media.js';
import { createStreamRouter } from './routes/stream.js';
import { MediaProviderService } from './services/provider.js';
import { UserStore } from './store/users.js';

export function createApp(config: AppConfig, logger: Logger): express.Express {
  const app = express();
  app.set('trust proxy', config.trustProxyHops);
  app.disable('x-powered-by');

  app.use(requestIdMiddleware());
  app.use(securityHeadersMiddleware());
  app.use(requestLoggerMiddleware(logger, config));
  app.use(corsAllowlistMiddleware(config));
  app.use(express.json({ limit: '64kb' }));

  const globalLimiter = createRateLimiter({
    name: 'global',
    windowMs: 60 * 1000,
    maxRequests: config.rateLimitGlobalPerMin,
    config,
  });

  app.get('/health', (_req, res) => {
    res.json({ ok: true, service: 'movie-room-proxy-api' });
  });

  app.get('/ready', (_req, res) => {
    res.json({
      ok: true,
      allowedMediaHostsConfigured: config.allowedMediaHosts.length > 0,
      firebaseAuthEnabled: Boolean(config.firebaseProjectId),
    });
  });

  const userStore = new UserStore(config.dataDir);
  const provider = new MediaProviderService(config, logger);

  app.use('/api/auth', globalLimiter, createAuthRouter(config, userStore, logger));
  app.use('/api/media', globalLimiter, createMediaRouter(config, provider, logger));
  app.use('/api/stream', createStreamRouter(config, logger));

  app.use(notFoundHandler());
  app.use(errorHandler(logger));

  return app;
}

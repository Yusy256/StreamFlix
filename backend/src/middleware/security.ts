import crypto from 'crypto';
import type { ErrorRequestHandler, Request, RequestHandler } from 'express';
import type { AppConfig } from '../config.js';
import type { Logger } from '../logger.js';

export function getClientIp(req: Request, config: AppConfig): string {
  if (config.trustCloudflareHeaders) {
    const cfIp = req.headers['cf-connecting-ip'];
    if (typeof cfIp === 'string' && cfIp.trim()) {
      return cfIp.trim().split(',')[0].trim();
    }
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
}

export function requestIdMiddleware(): RequestHandler {
  return (req, res, next) => {
    const incoming = req.headers['x-request-id'];
    const id =
      typeof incoming === 'string' && /^[a-zA-Z0-9._-]{8,64}$/.test(incoming)
        ? incoming
        : crypto.randomUUID();
    res.locals.requestId = id;
    res.setHeader('X-Request-Id', id);
    next();
  };
}

export function requestLoggerMiddleware(logger: Logger, config: AppConfig): RequestHandler {
  return (req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      // Strip query string from logs so playback tickets are never written to disk/stdout
      logger.info('http_request', {
        requestId: res.locals.requestId,
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs: Date.now() - start,
        ip: getClientIp(req, config),
        client: String(req.headers['x-client-platform'] || '').slice(0, 24) || undefined,
      });
    });
    next();
  };
}

export function securityHeadersMiddleware(): RequestHandler {
  return (_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.removeHeader('X-Powered-By');
    next();
  };
}

export function corsAllowlistMiddleware(config: AppConfig): RequestHandler {
  const allowedSet = new Set(config.allowedOrigins);
  return (req, res, next) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    res.setHeader('Vary', 'Origin');

    // Allow non-browser clients (Android ExoPlayer/OkHttp, curl health checks) without Origin header
    if (!origin) {
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
      next();
      return;
    }

    if (!allowedSet.has(origin)) {
      res.status(403).json({ error: 'Origin not permitted by CORS policy.' });
      return;
    }

    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET,HEAD,POST,OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Authorization,Content-Type,Range,X-Client-Platform,X-Request-Id'
    );
    res.setHeader(
      'Access-Control-Expose-Headers',
      'Content-Range,Accept-Ranges,Content-Length,Content-Type,X-Request-Id'
    );
    res.setHeader('Access-Control-Max-Age', '600');

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  };
}

interface RateBucket {
  count: number;
  resetAt: number;
}

export function createRateLimiter(options: {
  name: string;
  windowMs: number;
  maxRequests: number;
  config: AppConfig;
  keyFn?: (req: Request) => string;
}): RequestHandler {
  const buckets = new Map<string, RateBucket>();

  const timer = setInterval(() => {
    const now = Date.now();
    for (const [k, b] of buckets.entries()) {
      if (b.resetAt <= now) buckets.delete(k);
    }
  }, Math.min(options.windowMs, 60_000));
  timer.unref();

  return (req, res, next) => {
    const key = options.keyFn
      ? options.keyFn(req)
      : `${options.name}:${getClientIp(req, options.config)}`;
    const now = Date.now();
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + options.windowMs };
      if (buckets.size > 50_000) {
        const oldest = buckets.keys().next().value;
        if (oldest) buckets.delete(oldest);
      }
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, options.maxRequests - bucket.count);
    res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(bucket.resetAt / 1000)));

    if (bucket.count > options.maxRequests) {
      const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfter));
      res.status(429).json({ error: 'Too many requests. Please slow down and try again.' });
      return;
    }
    next();
  };
}

export function notFoundHandler(): RequestHandler {
  return (_req, res) => {
    res.status(404).json({ error: 'Route not found.' });
  };
}

export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (err, _req, res, _next) => {
    const status =
      typeof (err as { status?: unknown })?.status === 'number' &&
      (err as { status: number }).status >= 400 &&
      (err as { status: number }).status < 600
        ? (err as { status: number }).status
        : 500;

    logger.error('unhandled_error', {
      requestId: res.locals.requestId,
      status,
      error: err instanceof Error ? err : new Error(String(err)),
    });

    if (res.headersSent) return;
    res.status(status).json({
      error: status >= 500 ? 'Internal server error.' : (err as Error).message || 'Request failed.',
      requestId: res.locals.requestId,
    });
  };
}

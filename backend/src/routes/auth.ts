import crypto from 'crypto';
import express from 'express';
import type { AppConfig } from '../config.js';
import type { Logger } from '../logger.js';
import { type AuthenticatedRequest, createRequireAuth } from '../middleware/auth.js';
import { createRateLimiter } from '../middleware/security.js';
import { hashPassword, verifyPassword } from '../security/passwords.js';
import { type AccessTokenPayload, signJwtHs256, verifyJwtHs256 } from '../security/tokens.js';
import type { StoredUser, UserStore } from '../store/users.js';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function issueTokenPair(user: StoredUser, config: AppConfig) {
  const now = Math.floor(Date.now() / 1000);
  const accessToken = signJwtHs256<AccessTokenPayload>(
    {
      sub: user.id,
      email: user.email,
      role: user.role,
      typ: 'access',
      jti: crypto.randomUUID(),
      iat: now,
      exp: now + config.accessTokenTtlSec,
    },
    config.jwtSecret
  );
  const refreshToken = signJwtHs256<AccessTokenPayload>(
    {
      sub: user.id,
      email: user.email,
      role: user.role,
      typ: 'refresh',
      jti: crypto.randomUUID(),
      iat: now,
      exp: now + config.refreshTokenTtlSec,
    },
    config.jwtSecret
  );
  return {
    tokenType: 'Bearer',
    accessToken,
    expiresIn: config.accessTokenTtlSec,
    refreshToken,
    refreshExpiresIn: config.refreshTokenTtlSec,
    user: {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      role: user.role,
    },
  };
}

export function createAuthRouter(config: AppConfig, userStore: UserStore, logger: Logger): express.Router {
  const router = express.Router();
  const requireAuth = createRequireAuth(config);
  const authLimiter = createRateLimiter({
    name: 'auth',
    windowMs: 15 * 60 * 1000,
    maxRequests: config.rateLimitAuthPer15Min,
    config,
  });

  router.post('/register', authLimiter, async (req, res, next) => {
    try {
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const displayName =
        typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';

      if (!EMAIL_REGEX.test(email) || email.length > 160) {
        res.status(400).json({ error: 'Please provide a valid email address.' });
        return;
      }
      if (password.length < 10 || password.length > 128) {
        res.status(400).json({ error: 'Password must be between 10 and 128 characters.' });
        return;
      }

      const passwordHash = await hashPassword(password);
      const user = userStore.create({ email, displayName, passwordHash });
      logger.info('user_registered', { userId: user.id, role: user.role });
      res.status(201).json(issueTokenPair(user, config));
    } catch (err) {
      if (err instanceof Error && err.message === 'EMAIL_EXISTS') {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }
      next(err);
    }
  });

  router.post('/login', authLimiter, async (req, res, next) => {
    try {
      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      if (!email || !password || password.length > 128) {
        res.status(400).json({ error: 'Email and password are required.' });
        return;
      }

      const user = userStore.findByEmail(email);
      if (!user || !(await verifyPassword(password, user.passwordHash))) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      logger.info('user_logged_in', { userId: user.id });
      res.json(issueTokenPair(user, config));
    } catch (err) {
      next(err);
    }
  });

  router.post('/refresh', authLimiter, (req, res) => {
    const rawRefresh = typeof req.body?.refreshToken === 'string' ? req.body.refreshToken.trim() : '';
    if (!rawRefresh) {
      res.status(400).json({ error: 'refreshToken is required.' });
      return;
    }

    const payload = verifyJwtHs256<AccessTokenPayload>(rawRefresh, config.jwtSecret);
    if (!payload || payload.typ !== 'refresh' || userStore.isRefreshTokenRevoked(payload.jti)) {
      res.status(401).json({ error: 'Invalid or expired refresh token.' });
      return;
    }

    const user = userStore.findById(payload.sub);
    if (!user) {
      res.status(401).json({ error: 'Account no longer exists.' });
      return;
    }

    // Rotate refresh token on every use
    userStore.revokeRefreshToken(payload.jti, payload.exp);
    res.json(issueTokenPair(user, config));
  });

  router.post('/logout', (req, res) => {
    const rawRefresh = typeof req.body?.refreshToken === 'string' ? req.body.refreshToken.trim() : '';
    if (rawRefresh) {
      const payload = verifyJwtHs256<AccessTokenPayload>(rawRefresh, config.jwtSecret);
      if (payload && payload.typ === 'refresh') {
        userStore.revokeRefreshToken(payload.jti, payload.exp);
      }
    }
    res.status(200).json({ ok: true });
  });

  router.get('/me', requireAuth, (req, res) => {
    const authUser = (req as AuthenticatedRequest).user!;
    const localUser = authUser.provider === 'local' ? userStore.findById(authUser.id) : null;
    res.json({
      id: authUser.id,
      email: authUser.email,
      displayName: localUser?.displayName || authUser.email,
      role: authUser.role,
      provider: authUser.provider,
    });
  });

  return router;
}

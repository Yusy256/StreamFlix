import express from 'express';
import type { AppConfig } from '../config.js';
import type { Logger } from '../logger.js';
import { type AuthenticatedRequest, createRequireAuth } from '../middleware/auth.js';
import { validateOutboundMediaUrl } from '../security/ssrf.js';
import { signPlaybackTicket } from '../security/tokens.js';
import type { MediaProviderService } from '../services/provider.js';

export function createMediaRouter(
  config: AppConfig,
  provider: MediaProviderService,
  logger: Logger
): express.Router {
  const router = express.Router();
  const requireAuth = createRequireAuth(config);

  router.get('/catalog', requireAuth, async (_req, res, next) => {
    try {
      const items = await provider.listCatalog();
      res.json({ count: items.length, items });
    } catch (err) {
      next(err);
    }
  });

  router.get('/:mediaId', requireAuth, async (req, res, next) => {
    try {
      const mediaId = String(req.params.mediaId || '').trim();
      if (!/^[a-zA-Z0-9._-]{1,100}$/.test(mediaId)) {
        res.status(400).json({ error: 'Invalid mediaId.' });
        return;
      }
      const record = await provider.resolveMedia(mediaId);
      if (!record) {
        res.status(404).json({ error: 'Media item not found.' });
        return;
      }
      res.json(provider.toPublicItem(record));
    } catch (err) {
      next(err);
    }
  });

  // Issues a short-lived signed playback ticket bound to the authenticated user & registered media ID
  router.post('/authorize', requireAuth, async (req, res, next) => {
    try {
      const user = (req as AuthenticatedRequest).user!;
      const mediaId = typeof req.body?.mediaId === 'string' ? req.body.mediaId.trim() : '';
      if (!/^[a-zA-Z0-9._-]{1,100}$/.test(mediaId)) {
        res.status(400).json({ error: 'Valid mediaId is required.' });
        return;
      }

      const record = await provider.resolveMedia(mediaId);
      if (!record) {
        res.status(404).json({ error: 'Media item not found.' });
        return;
      }

      try {
        await validateOutboundMediaUrl(record.streamUrl, config.allowedMediaHosts);
      } catch (err) {
        logger.warn('media_source_rejected', {
          mediaId,
          userId: user.id,
          reason: err instanceof Error ? err.message : 'disallowed',
        });
        res.status(403).json({
          error: 'This media source is not permitted by server allowlist policy.',
        });
        return;
      }

      const ticket = signPlaybackTicket(
        {
          sub: user.id,
          mediaId: record.id,
          url: record.streamUrl,
          kind: record.kind === 'hls' ? 'hls' : 'direct',
        },
        config.playbackTicketTtlSec,
        config.playbackSigningSecret
      );

      const endpoint =
        record.kind === 'hls'
          ? `${config.publicBaseUrl}/api/stream/hls?ticket=${encodeURIComponent(ticket)}`
          : `${config.publicBaseUrl}/api/stream/proxy?ticket=${encodeURIComponent(ticket)}`;

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        mediaId: record.id,
        kind: record.kind === 'hls' ? 'hls' : 'direct',
        playbackUrl: endpoint,
        ticket,
        expiresIn: config.playbackTicketTtlSec,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}

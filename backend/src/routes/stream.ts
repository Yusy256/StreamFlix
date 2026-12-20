import express from 'express';
import { Readable } from 'stream';
import type { ReadableStream as NodeWebReadableStream } from 'stream/web';
import type { AppConfig } from '../config.js';
import type { Logger } from '../logger.js';
import { type AuthenticatedRequest, createRequirePlaybackTicket } from '../middleware/auth.js';
import { createRateLimiter, getClientIp } from '../middleware/security.js';
import { safeMediaFetch } from '../security/ssrf.js';
import { rewriteHlsManifest } from '../services/hls.js';

function buildSafeRangeHeader(rawRange: string | undefined, maxChunkBytes: number): string | undefined {
  if (!rawRange) return undefined;
  const trimmed = rawRange.trim();
  const match = trimmed.match(/^bytes=(\d*)-(\d*)$/);
  if (!match) return `bytes=0-${maxChunkBytes - 1}`;

  const [, startStr, endStr] = match;
  if (!startStr && endStr) {
    const suffix = Math.min(maxChunkBytes, Math.max(1, Number(endStr) || 1));
    return `bytes=-${suffix}`;
  }
  const start = Math.max(0, Number(startStr || 0));
  if (!Number.isFinite(start)) return `bytes=0-${maxChunkBytes - 1}`;
  if (!endStr) {
    return `bytes=${start}-${start + maxChunkBytes - 1}`;
  }
  const end = Number(endStr);
  if (!Number.isFinite(end) || end < start) {
    return `bytes=${start}-${start + maxChunkBytes - 1}`;
  }
  return `bytes=${start}-${Math.min(end, start + maxChunkBytes - 1)}`;
}

function isHlsPlaylist(url: URL, contentType: string): boolean {
  const ct = contentType.toLowerCase();
  return (
    ct.includes('mpegurl') ||
    ct.includes('x-mpegurl') ||
    url.pathname.toLowerCase().endsWith('.m3u8')
  );
}

function isSameOrigin(targetUrl: string, baseUrl: string): boolean {
  if (!baseUrl) return false;
  try {
    return new URL(targetUrl).origin === new URL(baseUrl).origin;
  } catch {
    return false;
  }
}

export function createStreamRouter(config: AppConfig, logger: Logger): express.Router {
  const router = express.Router();
  const requireTicket = createRequirePlaybackTicket(config);
  const streamLimiter = createRateLimiter({
    name: 'stream',
    windowMs: 60 * 1000,
    maxRequests: config.rateLimitStreamPerMin,
    config,
    keyFn: (req) => {
      const userId = (req as AuthenticatedRequest).playbackTicket?.sub;
      return `stream:${userId || getClientIp(req, config)}`;
    },
  });

  // Authorized MP4/WebM HTTP Range streaming proxy
  router.get('/proxy', requireTicket, streamLimiter, async (req, res) => {
    const ticket = (req as AuthenticatedRequest).playbackTicket!;
    const abortController = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) abortController.abort();
    };
    res.on('close', onClose);

    try {
      const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : undefined;
      const upstreamHeaders: Record<string, string> = { Accept: '*/*' };
      const cappedRange = buildSafeRangeHeader(rangeHeader, config.maxRangeChunkBytes);
      if (cappedRange) upstreamHeaders.Range = cappedRange;
      if (config.providerApiKey && isSameOrigin(ticket.url, config.providerBaseUrl)) {
        upstreamHeaders.Authorization = `Bearer ${config.providerApiKey}`;
      }

      const { response: upstream } = await safeMediaFetch(ticket.url, {
        method: req.method === 'HEAD' ? 'HEAD' : 'GET',
        headers: upstreamHeaders,
        signal: abortController.signal,
        timeoutMs: config.upstreamTimeoutMs,
        allowedMediaHosts: config.allowedMediaHosts,
      });

      if (!upstream.ok && upstream.status !== 206) {
        upstream.body?.cancel().catch(() => {});
        res.off('close', onClose);
        logger.warn('upstream_stream_rejected', {
          requestId: res.locals.requestId,
          mediaId: ticket.mediaId,
          upstreamStatus: upstream.status,
        });
        res.setHeader('Cache-Control', 'no-store');
        res.status(upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502).json({
          error: `Upstream media source returned HTTP ${upstream.status}.`,
        });
        return;
      }

      const contentType = upstream.headers.get('content-type') || 'video/mp4';
      if (contentType.toLowerCase().includes('text/html')) {
        upstream.body?.cancel().catch(() => {});
        res.off('close', onClose);
        res.status(502).json({ error: 'Upstream source did not return a valid media stream.' });
        return;
      }

      res.status(upstream.status);
      res.setHeader('Content-Type', contentType);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      // Authenticated stream responses must never be cached publicly on Cloudflare
      res.setHeader('Cache-Control', 'private, no-store, no-transform');

      for (const headerName of ['content-range', 'content-length', 'etag', 'last-modified']) {
        const val = upstream.headers.get(headerName);
        if (val) res.setHeader(headerName, val);
      }

      if (req.method === 'HEAD' || !upstream.body) {
        upstream.body?.cancel().catch(() => {});
        res.off('close', onClose);
        res.end();
        return;
      }

      const nodeStream = Readable.fromWeb(upstream.body as unknown as NodeWebReadableStream);
      nodeStream.on('error', () => {
        res.off('close', onClose);
        if (!res.headersSent) res.status(502).json({ error: 'Stream interrupted.' });
        else res.destroy();
      });
      nodeStream.on('end', () => res.off('close', onClose));
      nodeStream.pipe(res);
    } catch (err) {
      res.off('close', onClose);
      if (abortController.signal.aborted || res.headersSent) return;
      logger.warn('stream_proxy_error', {
        requestId: res.locals.requestId,
        mediaId: ticket.mediaId,
        error: err,
      });
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to stream media source.',
      });
    }
  });

  // Authorized HLS (.m3u8 manifest & media segment) proxy
  router.get('/hls', requireTicket, streamLimiter, async (req, res) => {
    const ticket = (req as AuthenticatedRequest).playbackTicket!;
    const abortController = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) abortController.abort();
    };
    res.on('close', onClose);

    try {
      const upstreamHeaders: Record<string, string> = { Accept: '*/*' };
      const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : undefined;
      const cappedRange = buildSafeRangeHeader(rangeHeader, config.maxRangeChunkBytes);
      if (cappedRange) upstreamHeaders.Range = cappedRange;
      if (config.providerApiKey && isSameOrigin(ticket.url, config.providerBaseUrl)) {
        upstreamHeaders.Authorization = `Bearer ${config.providerApiKey}`;
      }

      const { response: upstream, finalUrl } = await safeMediaFetch(ticket.url, {
        method: 'GET',
        headers: upstreamHeaders,
        signal: abortController.signal,
        timeoutMs: config.upstreamTimeoutMs,
        allowedMediaHosts: config.allowedMediaHosts,
      });

      if (!upstream.ok && upstream.status !== 206) {
        upstream.body?.cancel().catch(() => {});
        res.off('close', onClose);
        res.setHeader('Cache-Control', 'no-store');
        res.status(upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502).json({
          error: `Upstream HLS source returned HTTP ${upstream.status}.`,
        });
        return;
      }

      const contentType = upstream.headers.get('content-type') || '';
      if (isHlsPlaylist(finalUrl, contentType)) {
        const declaredLen = Number(upstream.headers.get('content-length') || 0);
        if (declaredLen > config.maxHlsManifestBytes) {
          upstream.body?.cancel().catch(() => {});
          res.off('close', onClose);
          res.status(502).json({ error: 'HLS playlist exceeds maximum allowed size.' });
          return;
        }
        const buf = Buffer.from(await upstream.arrayBuffer());
        if (buf.length > config.maxHlsManifestBytes) {
          res.off('close', onClose);
          res.status(502).json({ error: 'HLS playlist exceeds maximum allowed size.' });
          return;
        }

        const rewritten = rewriteHlsManifest({
          manifestText: buf.toString('utf8'),
          basePlaylistUrl: finalUrl.toString(),
          publicBaseUrl: config.publicBaseUrl,
          userId: ticket.sub,
          mediaId: ticket.mediaId,
          ticketTtlSec: config.playbackTicketTtlSec,
          signingSecret: config.playbackSigningSecret,
        });

        res.off('close', onClose);
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, no-store, no-transform');
        res.send(rewritten);
        return;
      }

      if (contentType.toLowerCase().includes('text/html')) {
        upstream.body?.cancel().catch(() => {});
        res.off('close', onClose);
        res.status(502).json({ error: 'Upstream HLS source returned unexpected HTML content.' });
        return;
      }

      res.status(upstream.status);
      res.setHeader('Content-Type', contentType || 'video/mp2t');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store, no-transform');
      for (const headerName of ['content-range', 'content-length', 'accept-ranges']) {
        const val = upstream.headers.get(headerName);
        if (val) res.setHeader(headerName, val);
      }

      if (!upstream.body) {
        res.off('close', onClose);
        res.end();
        return;
      }

      const nodeStream = Readable.fromWeb(upstream.body as unknown as NodeWebReadableStream);
      nodeStream.on('error', () => {
        res.off('close', onClose);
        if (!res.headersSent) res.status(502).json({ error: 'Segment stream interrupted.' });
        else res.destroy();
      });
      nodeStream.on('end', () => res.off('close', onClose));
      nodeStream.pipe(res);
    } catch (err) {
      res.off('close', onClose);
      if (abortController.signal.aborted || res.headersSent) return;
      logger.warn('hls_proxy_error', {
        requestId: res.locals.requestId,
        mediaId: ticket.mediaId,
        error: err,
      });
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to proxy HLS resource.',
      });
    }
  });

  return router;
}

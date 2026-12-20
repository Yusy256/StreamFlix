import type { Request, RequestHandler } from 'express';
import type { AppConfig } from '../config.js';
import {
  type AccessTokenPayload,
  type PlaybackTicketPayload,
  type VerifiedUser,
  verifyFirebaseIdToken,
  verifyJwtHs256,
  verifyPlaybackTicket,
} from '../security/tokens.js';

export interface AuthenticatedRequest extends Request {
  user?: VerifiedUser;
  playbackTicket?: PlaybackTicketPayload;
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
}

export function createRequireAuth(config: AppConfig): RequestHandler {
  return (req, res, next) => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Authentication required. Provide a Bearer token.' });
      return;
    }

    // 1. Check built-in HS256 access token first
    const localPayload = verifyJwtHs256<AccessTokenPayload>(token, config.jwtSecret);
    if (localPayload && localPayload.typ === 'access') {
      (req as AuthenticatedRequest).user = {
        id: localPayload.sub,
        email: localPayload.email,
        role: localPayload.role,
        provider: 'local',
      };
      next();
      return;
    }

    // 2. Optionally verify Firebase Auth ID token for existing web/Android Firebase users
    if (config.firebaseProjectId) {
      void verifyFirebaseIdToken(token, config.firebaseProjectId)
        .then((fbUser) => {
          if (!fbUser) {
            res.status(401).json({ error: 'Invalid or expired access token.' });
            return;
          }
          (req as AuthenticatedRequest).user = fbUser;
          next();
        })
        .catch(() => {
          res.status(401).json({ error: 'Unable to verify authentication token.' });
        });
      return;
    }

    res.status(401).json({ error: 'Invalid or expired access token.' });
  };
}

export function createRequirePlaybackTicket(config: AppConfig): RequestHandler {
  return (req, res, next) => {
    const queryTicket = typeof req.query.ticket === 'string' ? req.query.ticket.trim() : '';
    const rawTicket = queryTicket || extractBearerToken(req);
    if (!rawTicket) {
      res.status(401).json({ error: 'Playback authorization ticket is required.' });
      return;
    }

    const ticket = verifyPlaybackTicket(rawTicket, config.playbackSigningSecret);
    if (!ticket) {
      res.status(403).json({ error: 'Invalid or expired playback ticket.' });
      return;
    }

    (req as AuthenticatedRequest).playbackTicket = ticket;
    next();
  };
}

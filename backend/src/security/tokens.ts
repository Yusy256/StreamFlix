import crypto from 'crypto';

export interface AccessTokenPayload {
  sub: string;
  email: string;
  role: 'user' | 'admin';
  typ: 'access' | 'refresh';
  jti: string;
  iat: number;
  exp: number;
}

export interface PlaybackTicketPayload {
  sub: string;
  mediaId: string;
  url: string;
  kind: 'direct' | 'hls';
  iat: number;
  exp: number;
}

export interface VerifiedUser {
  id: string;
  email: string;
  role: 'user' | 'admin';
  provider: 'local' | 'firebase';
}

function b64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function b64UrlDecode(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4;
  return Buffer.from(pad ? normalized + '='.repeat(4 - pad) : normalized, 'base64');
}

function hmacSign(data: string, secret: Buffer): string {
  return b64UrlEncode(crypto.createHmac('sha256', secret).update(data, 'utf8').digest());
}

function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function signJwtHs256<T extends object>(payload: T, secret: Buffer): string {
  const header = b64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64UrlEncode(JSON.stringify(payload));
  const sig = hmacSign(`${header}.${body}`, secret);
  return `${header}.${body}.${sig}`;
}

export function verifyJwtHs256<T extends { exp?: number }>(token: string, secret: Buffer): T | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, bodyB64, sigB64] = parts;
  if (!headerB64 || !bodyB64 || !sigB64) return null;

  let header: { alg?: string };
  try {
    header = JSON.parse(b64UrlDecode(headerB64).toString('utf8')) as { alg?: string };
  } catch {
    return null;
  }
  if (header.alg !== 'HS256') return null;

  const expectedSig = hmacSign(`${headerB64}.${bodyB64}`, secret);
  if (!safeEqualString(sigB64, expectedSig)) return null;

  let payload: T;
  try {
    payload = JSON.parse(b64UrlDecode(bodyB64).toString('utf8')) as T;
  } catch {
    return null;
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    return null;
  }
  return payload;
}

export function signPlaybackTicket(
  payload: Omit<PlaybackTicketPayload, 'iat' | 'exp'>,
  ttlSec: number,
  secret: Buffer
): string {
  const now = Math.floor(Date.now() / 1000);
  return signJwtHs256<PlaybackTicketPayload>(
    { ...payload, iat: now, exp: now + ttlSec },
    secret
  );
}

export function verifyPlaybackTicket(token: string, secret: Buffer): PlaybackTicketPayload | null {
  const payload = verifyJwtHs256<PlaybackTicketPayload>(token, secret);
  if (!payload) return null;
  if (
    typeof payload.sub !== 'string' ||
    typeof payload.mediaId !== 'string' ||
    typeof payload.url !== 'string' ||
    (payload.kind !== 'direct' && payload.kind !== 'hls')
  ) {
    return null;
  }
  return payload;
}

// Optional Firebase ID token verifier (RS256 against Google's public JWKS)
const FIREBASE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

interface JwkCache {
  keys: Map<string, crypto.KeyObject>;
  expiresAt: number;
}

let firebaseJwkCache: JwkCache | null = null;

async function getFirebasePublicKey(kid: string): Promise<crypto.KeyObject | null> {
  if (firebaseJwkCache && firebaseJwkCache.expiresAt > Date.now()) {
    return firebaseJwkCache.keys.get(kid) ?? null;
  }
  try {
    const resp = await fetch(FIREBASE_JWKS_URL, { signal: AbortSignal.timeout(8000) });
    if (!resp.ok) return null;
    const json = (await resp.json()) as { keys?: Array<Record<string, unknown>> };
    const map = new Map<string, crypto.KeyObject>();
    for (const jwk of json.keys || []) {
      const keyId = typeof jwk.kid === 'string' ? jwk.kid : '';
      if (!keyId) continue;
      const keyObj = crypto.createPublicKey({ key: jwk as crypto.JsonWebKey, format: 'jwk' });
      map.set(keyId, keyObj);
    }
    const maxAgeMatch = (resp.headers.get('cache-control') || '').match(/max-age=(\d+)/);
    const ttlMs = maxAgeMatch ? Math.min(Number(maxAgeMatch[1]), 3600) * 1000 : 1800 * 1000;
    firebaseJwkCache = { keys: map, expiresAt: Date.now() + ttlMs };
    return map.get(kid) ?? null;
  } catch {
    return null;
  }
}

export async function verifyFirebaseIdToken(
  token: string,
  projectId: string
): Promise<VerifiedUser | null> {
  if (!projectId) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, bodyB64, sigB64] = parts;
  if (!headerB64 || !bodyB64 || !sigB64) return null;

  let header: { alg?: string; kid?: string };
  let claims: Record<string, unknown>;
  try {
    header = JSON.parse(b64UrlDecode(headerB64).toString('utf8')) as { alg?: string; kid?: string };
    claims = JSON.parse(b64UrlDecode(bodyB64).toString('utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }

  if (header.alg !== 'RS256' || !header.kid) return null;

  const publicKey = await getFirebasePublicKey(header.kid);
  if (!publicKey) return null;

  const signingInput = Buffer.from(`${headerB64}.${bodyB64}`, 'utf8');
  const signature = b64UrlDecode(sigB64);
  const valid = crypto.verify('RSA-SHA256', signingInput, publicKey, signature);
  if (!valid) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  const exp = Number(claims.exp);
  const iat = Number(claims.iat);
  const aud = String(claims.aud ?? '');
  const iss = String(claims.iss ?? '');
  const sub = String(claims.sub ?? '');

  if (!Number.isFinite(exp) || exp <= nowSec) return null;
  if (!Number.isFinite(iat) || iat > nowSec + 60) return null;
  if (aud !== projectId) return null;
  if (iss !== `https://securetoken.google.com/${projectId}`) return null;
  if (!sub || sub.length > 128) return null;

  return {
    id: sub,
    email: typeof claims.email === 'string' ? claims.email : '',
    role: claims.admin === true ? 'admin' : 'user',
    provider: 'firebase',
  };
}

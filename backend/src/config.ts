import 'dotenv/config';
import crypto from 'crypto';
import path from 'path';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface AppConfig {
  nodeEnv: string;
  isProduction: boolean;
  port: number;
  host: string;
  logLevel: LogLevel;
  trustProxyHops: number;
  trustCloudflareHeaders: boolean;
  allowedOrigins: string[];
  publicBaseUrl: string;
  allowedMediaHosts: string[];
  providerBaseUrl: string;
  providerApiKey: string;
  firebaseProjectId: string;
  jwtSecret: Buffer;
  playbackSigningSecret: Buffer;
  usingEphemeralSecrets: boolean;
  accessTokenTtlSec: number;
  refreshTokenTtlSec: number;
  playbackTicketTtlSec: number;
  maxRangeChunkBytes: number;
  maxHlsManifestBytes: number;
  upstreamTimeoutMs: number;
  rateLimitGlobalPerMin: number;
  rateLimitAuthPer15Min: number;
  rateLimitStreamPerMin: number;
  dataDir: string;
}

function parseIntEnv(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number.parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function parseCsvList(raw: string | undefined): string[] {
  return String(raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function normalizeOrigin(origin: string): string | null {
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function resolveSecret(envName: string, isProduction: boolean): { buf: Buffer; ephemeral: boolean } {
  const raw = process.env[envName]?.trim();
  if (raw && raw.length >= 32) {
    return { buf: Buffer.from(raw, 'utf8'), ephemeral: false };
  }
  if (isProduction && process.env.ALLOW_EPHEMERAL_SECRETS !== 'true') {
    throw new Error(
      `Missing or weak ${envName}. Set a random secret of at least 32 characters in your .env file (e.g. openssl rand -hex 32).`
    );
  }
  return { buf: crypto.randomBytes(32), ephemeral: true };
}

function loadLogLevel(raw: string | undefined): LogLevel {
  const lower = String(raw ?? 'info').toLowerCase();
  if (lower === 'debug' || lower === 'info' || lower === 'warn' || lower === 'error') {
    return lower;
  }
  return 'info';
}

export function loadConfig(): AppConfig {
  const nodeEnv = process.env.NODE_ENV?.trim() || 'development';
  const isProduction = nodeEnv === 'production';

  const jwt = resolveSecret('JWT_SECRET', isProduction);
  const playback = resolveSecret('PLAYBACK_SIGNING_SECRET', isProduction);

  const allowedOrigins = parseCsvList(process.env.ALLOWED_ORIGINS)
    .map(normalizeOrigin)
    .filter((v): v is string => v !== null);

  if (!isProduction && allowedOrigins.length === 0) {
    allowedOrigins.push('http://localhost:3000', 'http://localhost:5173');
  }

  const allowedMediaHosts = parseCsvList(process.env.ALLOWED_MEDIA_HOSTS).map((h) =>
    h.toLowerCase().replace(/^\.+/, '')
  );

  const rawProviderBase = (process.env.PROVIDER_BASE_URL || '').trim().replace(/\/+$/, '');
  const rawPublicBase = (process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');

  const port = parseIntEnv(process.env.PORT, 4000, 1, 65535);
  const host = process.env.HOST?.trim() || '0.0.0.0';

  return {
    nodeEnv,
    isProduction,
    port,
    host,
    logLevel: loadLogLevel(process.env.LOG_LEVEL),
    trustProxyHops: parseIntEnv(process.env.TRUST_PROXY_HOPS, 1, 0, 5),
    trustCloudflareHeaders: String(process.env.TRUST_CLOUDFLARE_HEADERS ?? 'false').toLowerCase() === 'true',
    allowedOrigins,
    publicBaseUrl: rawPublicBase || `http://localhost:${port}`,
    allowedMediaHosts,
    providerBaseUrl: rawProviderBase,
    providerApiKey: (process.env.PROVIDER_API_KEY || '').trim(),
    firebaseProjectId: (process.env.FIREBASE_PROJECT_ID || '').trim(),
    jwtSecret: jwt.buf,
    playbackSigningSecret: playback.buf,
    usingEphemeralSecrets: jwt.ephemeral || playback.ephemeral,
    accessTokenTtlSec: parseIntEnv(process.env.ACCESS_TOKEN_TTL_SEC, 900, 60, 86400),
    refreshTokenTtlSec: parseIntEnv(process.env.REFRESH_TOKEN_TTL_SEC, 604800, 300, 2592000),
    playbackTicketTtlSec: parseIntEnv(process.env.PLAYBACK_TICKET_TTL_SEC, 300, 30, 3600),
    maxRangeChunkBytes: parseIntEnv(process.env.MAX_RANGE_CHUNK_BYTES, 16 * 1024 * 1024, 65536, 64 * 1024 * 1024),
    maxHlsManifestBytes: parseIntEnv(process.env.MAX_HLS_MANIFEST_BYTES, 2 * 1024 * 1024, 4096, 10 * 1024 * 1024),
    upstreamTimeoutMs: parseIntEnv(process.env.UPSTREAM_TIMEOUT_MS, 20000, 2000, 60000),
    rateLimitGlobalPerMin: parseIntEnv(process.env.RATE_LIMIT_GLOBAL_PER_MIN, 120, 10, 5000),
    rateLimitAuthPer15Min: parseIntEnv(process.env.RATE_LIMIT_AUTH_PER_15MIN, 15, 3, 200),
    rateLimitStreamPerMin: parseIntEnv(process.env.RATE_LIMIT_STREAM_PER_MIN, 300, 20, 10000),
    dataDir: path.resolve(process.env.DATA_DIR?.trim() || './data'),
  };
}

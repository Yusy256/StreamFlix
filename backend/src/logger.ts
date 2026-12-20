import type { LogLevel } from './config.js';

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const REDACTED_KEYS = new Set([
  'password',
  'passwordhash',
  'authorization',
  'cookie',
  'set-cookie',
  'token',
  'accesstoken',
  'refreshtoken',
  'ticket',
  'apikey',
  'api_key',
  'provider_api_key',
  'secret',
  'jwt_secret',
  'playback_signing_secret',
]);

function sanitize(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[Truncated]';
  if (value === null || value === undefined) return value;
  if (value instanceof Error) {
    return { name: value.name, message: value.message };
  }
  if (Array.isArray(value)) {
    return value.slice(0, 25).map((item) => sanitize(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (REDACTED_KEYS.has(k.toLowerCase())) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitize(v, depth + 1);
      }
    }
    return out;
  }
  if (typeof value === 'string' && value.length > 500) {
    return `${value.slice(0, 500)}...[truncated]`;
  }
  return value;
}

export class Logger {
  private readonly minRank: number;

  constructor(level: LogLevel) {
    this.minRank = LEVEL_RANK[level];
  }

  private emit(level: LogLevel, msg: string, meta?: Record<string, unknown>): void {
    if (LEVEL_RANK[level] < this.minRank) return;
    const record: Record<string, unknown> = {
      ts: new Date().toISOString(),
      level,
      msg,
    };
    if (meta) {
      Object.assign(record, sanitize(meta) as Record<string, unknown>);
    }
    const line = JSON.stringify(record);
    if (level === 'error' || level === 'warn') {
      console.error(line);
    } else {
      console.log(line);
    }
  }

  debug(msg: string, meta?: Record<string, unknown>): void {
    this.emit('debug', msg, meta);
  }

  info(msg: string, meta?: Record<string, unknown>): void {
    this.emit('info', msg, meta);
  }

  warn(msg: string, meta?: Record<string, unknown>): void {
    this.emit('warn', msg, meta);
  }

  error(msg: string, meta?: Record<string, unknown>): void {
    this.emit('error', msg, meta);
  }
}

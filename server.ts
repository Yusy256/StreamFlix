import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { Readable } from 'stream';
import type { ReadableStream as NodeWebReadableStream } from 'stream/web';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

// MovieBox protocol constants (kept strictly server-side)
const SECRET_KEY_DEFAULT_B64 = 'NzZpUmwwN3MweFNOOWpxbUVXQXQ3OUVCSlp1bElRSXNWNjRGWnIyTw==';
const SECRET_KEY_ALT_B64 = 'WHFuMm5uTzQxL0w5Mm8xaXVYaFNMSFRiWHZZNFo1Wlo2Mm04bVNMQQ==';
const MODERN_USER_AGENT =
  'com.community.mbox.in/50020130 (Linux; U; Android 14; en_IN; Pixel 8; Build/UD1A.230803.041; Cronet/145.0.7582.0)';
const WEB_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Mobile Safari/537.36';
const API_BASE = 'https://h5-api.aoneroom.com/wefeed-h5api-bff';
const NATIVE_API_BASE = 'https://api3.aoneroom.com';
const BOOTSTRAP_HOST = 'https://apig.inmoviebox.com';
const BOOTSTRAP_URL = `${BOOTSTRAP_HOST}/wefeed-mobile-bff/tab/ranking-list?tabId=0&categoryType=4516404531735022304&page=1&perPage=1`;

const WEB_DOMAINS = [
  'https://123moviesfree.club',
  'https://movie-box.co',
  'https://movieboxonline.net',
  'https://h5-api.aoneroom.com',
  'https://netnaija.film',
  'https://movieboxhd.net',
];

const KNOWN_STUB_MARKER = 'b164fbfb4347792950bdfbfb563d39d9';
const SAFE_SUBJECT_ID_REGEX = /^\d{5,30}$/;
const SAFE_DETAIL_PATH_REGEX = /^[a-zA-Z0-9._-]{0,200}$/;

const CACHE_TTL = {
  HOME: 5 * 60 * 1000,
  LIST: 3 * 60 * 1000,
  DETAIL: 15 * 60 * 1000,
  EPISODES: 30 * 60 * 1000,
  STREAMS: 60 * 1000,
  CAPTIONS: 15 * 60 * 1000,
  VTT: 30 * 60 * 1000,
} as const;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

const responseCache = new Map<string, CacheEntry<unknown>>();
const vttCache = new Map<string, CacheEntry<string>>();

function getCached<T>(key: string): T | null {
  const entry = responseCache.get(key);
  if (entry && entry.expiresAt > Date.now()) {
    return entry.value as T;
  }
  return null;
}

function setCached<T>(key: string, value: T, ttlMs: number): void {
  if (responseCache.size > 400) {
    const oldest = responseCache.keys().next().value;
    if (oldest) responseCache.delete(oldest);
  }
  responseCache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

function b64Decode(input: string): Buffer {
  let normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4;
  if (pad) normalized += '='.repeat(4 - pad);
  return Buffer.from(normalized, 'base64');
}

function getSecretBytes(useAltKey = false): Buffer {
  const outer = useAltKey ? SECRET_KEY_ALT_B64 : SECRET_KEY_DEFAULT_B64;
  const inner = b64Decode(outer).toString('utf8');
  return b64Decode(inner);
}

function md5Hex(data: Buffer | string): string {
  return crypto.createHash('md5').update(data).digest('hex');
}

function generateDeviceId(): string {
  return crypto.randomBytes(16).toString('hex');
}

function generateClientToken(timestamp: number): string {
  const tsStr = String(timestamp);
  const reversed = tsStr.split('').reverse().join('');
  return `${tsStr},${md5Hex(Buffer.from(reversed, 'utf8'))}`;
}

function generateClientInfo(deviceId: string): string {
  return JSON.stringify({
    package_name: 'com.community.mbox.in',
    version_name: '4.0.03.0920.03',
    version_code: 50020130,
    os: 'android',
    os_version: '14',
    device_id: deviceId,
    install_store: 'official',
    gaid: '1b2212c1-dadf-43c3-a0c8-bd6ce48ae22d',
    brand: 'Google',
    model: 'Pixel 8',
    system_language: 'en',
    net: 'NETWORK_WIFI',
    region: 'IN',
    timezone: 'Asia/Calcutta',
    sp_code: '',
  });
}

function buildCanonicalString(
  method: string,
  accept: string,
  contentType: string,
  rawUrl: string,
  body: string | null,
  timestamp: number
): string {
  const parsed = new URL(rawUrl);
  const pathname = parsed.pathname || '/';
  let canonicalUrl = pathname;
  if (parsed.search) {
    const pairs = parsed.search
      .slice(1)
      .split('&')
      .filter(Boolean)
      .map((seg): [string, string] => {
        const idx = seg.indexOf('=');
        return idx >= 0 ? [seg.slice(0, idx), seg.slice(idx + 1)] : [seg, ''];
      })
      .sort((a, b) => a[0].localeCompare(b[0]));
    canonicalUrl = `${pathname}?${pairs.map(([k, v]) => `${k}=${v}`).join('&')}`;
  }

  const bodyBuf = body ? Buffer.from(body, 'utf8') : null;
  const bodyLength = bodyBuf ? String(bodyBuf.length) : '';
  const bodyHash = bodyBuf ? md5Hex(bodyBuf.subarray(0, 102400)) : '';

  return [
    method.toUpperCase(),
    accept,
    contentType,
    bodyLength,
    String(timestamp),
    bodyHash,
    canonicalUrl,
  ].join('\n');
}

function generateTrSignature(
  method: string,
  accept: string,
  contentType: string,
  rawUrl: string,
  body: string | null,
  timestamp: number,
  useAltKey = false
): string {
  const canonical = buildCanonicalString(method, accept, contentType, rawUrl, body, timestamp);
  const key = getSecretBytes(useAltKey);
  const digest = crypto.createHmac('md5', key).update(canonical, 'utf8').digest('base64');
  return `${timestamp}|2|${digest}`;
}

function buildAuthHeaders(options: {
  method: string;
  url: string;
  body?: string | null;
  token?: string | null;
  deviceId: string;
  useAltKey?: boolean;
  accept?: string;
  contentType?: string;
}): Record<string, string> {
  const ts = Date.now();
  const accept = options.accept ?? 'application/json';
  const contentType = options.contentType ?? 'application/json';
  const headers: Record<string, string> = {
    'user-agent': MODERN_USER_AGENT,
    accept,
    'content-type': contentType,
    'x-client-token': generateClientToken(ts),
    'x-tr-signature': generateTrSignature(
      options.method,
      accept,
      contentType,
      options.url,
      options.body ?? null,
      ts,
      options.useAltKey
    ),
    'x-client-info': generateClientInfo(options.deviceId),
    'x-client-status': '0',
  };
  if (options.token) {
    headers.authorization = `Bearer ${options.token}`;
  }
  return headers;
}

function extractPolicyResource(signCookie?: string | null): string | null {
  if (!signCookie) return null;

  const edgeMatch = signCookie.match(/Edge-Cache-Cookie=urlprefix=([^:;\s]+)/);
  if (edgeMatch) {
    try {
      const decoded = b64Decode(edgeMatch[1]).toString('utf8').replace(/\/+$/, '');
      if (decoded.startsWith('https://')) {
        return `${decoded}/index.mpd`;
      }
    } catch {
      // Ignore malformed token
    }
  }

  const cfMatch = signCookie.match(/CloudFront-Policy=([^;]+)/);
  if (cfMatch) {
    const raw = cfMatch[1];
    for (const mode of ['cf', 'std'] as const) {
      try {
        const candidate = mode === 'cf' ? raw.replace(/-/g, '+').replace(/_/g, '=') : raw;
        const data = JSON.parse(b64Decode(candidate).toString('utf8')) as {
          Statement?: Array<{ Resource?: string }>;
        };
        for (const stmt of data.Statement || []) {
          if (typeof stmt.Resource === 'string' && stmt.Resource.startsWith('https://')) {
            return `${stmt.Resource.replace(/\*+$/, '').replace(/\/+$/, '')}/index.mpd`;
          }
        }
      } catch {
        // Ignore malformed token
      }
    }
  }

  return null;
}

function isAllowedSubtitleHost(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    if (!host || host === 'localhost' || net.isIP(host) !== 0) return null;
    const allowed =
      host === 'hakunaymatata.com' ||
      host.endsWith('.hakunaymatata.com') ||
      host === 'aoneroom.com' ||
      host.endsWith('.aoneroom.com');
    return allowed ? parsed : null;
  } catch {
    return null;
  }
}

function isSafeHttpsUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith('https://')) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function srtToVtt(srt: string): string {
  const clean = srt
    .replace(/^\uFEFF/, '')
    .replace(/\r+/g, '')
    .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
  return `WEBVTT\n\n${clean}`;
}

function shiftVttTimestamps(vtt: string, offsetSeconds: number): string {
  if (!Number.isFinite(offsetSeconds) || offsetSeconds === 0) return vtt;
  const parseTs = (ts: string): number => {
    const [h, m, rest] = ts.split(':');
    const [s, ms] = rest.split('.');
    return Number(h) * 3600 + Number(m) * 60 + Number(s) + Number(ms) / 1000;
  };
  const fmtTs = (sec: number): string => {
    const clamped = Math.max(0, sec);
    const h = Math.floor(clamped / 3600);
    const m = Math.floor((clamped % 3600) / 60);
    const s = Math.floor(clamped % 60);
    const ms = Math.round((clamped - Math.floor(clamped)) * 1000);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
  };
  return vtt.replace(
    /(\d{2}:\d{2}:\d{2}\.\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}\.\d{3})/g,
    (_, start: string, end: string) => `${fmtTs(parseTs(start) + offsetSeconds)} --> ${fmtTs(parseTs(end) + offsetSeconds)}`
  );
}

function parseQualityValue(resStr: string): number {
  for (const q of [2160, 1440, 1080, 720, 480, 360, 240]) {
    if (resStr.includes(String(q))) return q;
  }
  return 0;
}

interface MovieBoxStreamItem {
  source: string;
  format: string;
  quality: string;
  quality_value: number;
  resolution_tag: string;
  url: string;
  size_mb: number;
  codec: string | null;
  duration_sec: number | null;
  is_stub: boolean;
  decoded_policy_url?: string | null;
  has_sign_cookie?: boolean;
}

interface MovieBoxCaptionItem {
  id: string;
  language: string;
  code: string;
  url: string;
  size: number | null;
}

class MovieBoxEngine {
  private deviceId = generateDeviceId();
  private bearerToken: string | null = null;
  private tokenFetchedAt = 0;
  private pendingTokenPromise: Promise<string> | null = null;

  async bootstrapToken(force = false): Promise<string> {
    if (this.bearerToken && !force && Date.now() - this.tokenFetchedAt < 45 * 60 * 1000) {
      return this.bearerToken;
    }
    if (!force && this.pendingTokenPromise) {
      return this.pendingTokenPromise;
    }

    const task = this.fetchBootstrapToken().finally(() => {
      if (this.pendingTokenPromise === task) {
        this.pendingTokenPromise = null;
      }
    });
    this.pendingTokenPromise = task;
    return task;
  }

  private async fetchBootstrapToken(): Promise<string> {

    const webBootstrapUrls = [
      `${API_BASE}/detail?subjectId=8906247916759695608`,
      ...WEB_DOMAINS.slice(0, 3).map(
        (domain) => `${domain}/wefeed-h5api-bff/detail?subjectId=8906247916759695608`
      ),
    ];

    let lastError = '';
    for (const url of webBootstrapUrls) {
      try {
        const resp = await fetch(url, {
          method: 'GET',
          headers: {
            'User-Agent': WEB_USER_AGENT,
            Referer: `${new URL(url).origin}/`,
            Accept: 'application/json',
          },
          signal: AbortSignal.timeout(10000),
        });
        const xUser = resp.headers.get('x-user');
        if (!xUser) {
          lastError = `HTTP ${resp.status}`;
          continue;
        }
        const parsed = JSON.parse(xUser) as { token?: string };
        if (parsed.token) {
          this.bearerToken = parsed.token;
          this.tokenFetchedAt = Date.now();
          return parsed.token;
        }
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'fetch failed';
      }
    }

    // Final fallback to native mobile bootstrap endpoint
    const headers = buildAuthHeaders({
      method: 'GET',
      url: BOOTSTRAP_URL,
      deviceId: this.deviceId,
    });
    try {
      const resp = await fetch(BOOTSTRAP_URL, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(12000),
      });
      const xUser = resp.headers.get('x-user');
      if (!xUser) {
        throw new Error(`Failed to bootstrap MovieBox token (HTTP ${resp.status})`);
      }
      const parsed = JSON.parse(xUser) as { token?: string };
      if (!parsed.token) {
        throw new Error('Empty token in MovieBox x-user response header');
      }
      this.bearerToken = parsed.token;
      this.tokenFetchedAt = Date.now();
      return parsed.token;
    } catch (err) {
      const detail = err instanceof Error ? err.message : lastError || 'unreachable';
      throw new Error(`Failed to bootstrap MovieBox token (${detail})`);
    }
  }

  async nativeRequest<T = Record<string, unknown>>(
    method: 'GET' | 'POST',
    endpointPath: string,
    bodyDict?: Record<string, unknown>,
    retryAuth = true
  ): Promise<T> {
    const fullUrl = `${NATIVE_API_BASE}${endpointPath}`;
    const token = await this.bootstrapToken();
    const bodyStr = bodyDict ? JSON.stringify(bodyDict) : null;
    const headers = buildAuthHeaders({
      method,
      url: fullUrl,
      body: bodyStr,
      token,
      deviceId: this.deviceId,
    });

    const resp = await fetch(fullUrl, {
      method,
      headers,
      body: bodyStr ?? undefined,
      signal: AbortSignal.timeout(25000),
    });

    if ((resp.status === 401 || resp.status === 441) && retryAuth) {
      await this.bootstrapToken(true);
      return this.nativeRequest<T>(method, endpointPath, bodyDict, false);
    }

    if (!resp.ok) {
      throw new Error(`MovieBox upstream returned HTTP ${resp.status}`);
    }

    return (await resp.json()) as T;
  }

  private detailPathIndex = new Map<string, string>();
  private streamIdIndex = new Map<string, string>();

  private rememberStreamId(subjectId: string, season: number, episode: number, streamId: unknown): void {
    const idStr = String(streamId || '').trim();
    if (!subjectId || !/^\d+$/.test(idStr)) return;
    if (this.streamIdIndex.size > 4000) {
      const oldest = this.streamIdIndex.keys().next().value;
      if (oldest) this.streamIdIndex.delete(oldest);
    }
    this.streamIdIndex.set(`${subjectId}:${season}:${episode}`, idStr);
  }

  private rememberDetailPath(subjectId: string, detailPath: string | null | undefined): void {
    if (!subjectId || !detailPath || !SAFE_DETAIL_PATH_REGEX.test(detailPath)) return;
    if (this.detailPathIndex.size > 4000) {
      const oldest = this.detailPathIndex.keys().next().value;
      if (oldest) this.detailPathIndex.delete(oldest);
    }
    this.detailPathIndex.set(subjectId, detailPath);
  }

  private async fetchWebDetailData(subjectId: string): Promise<{
    subject?: Record<string, unknown>;
    detailPath?: string;
    resource?: { seasons?: Array<{ se?: number; maxEp?: number; resolutions?: unknown[] }> };
  } | null> {
    try {
      const resp = await fetch(`${API_BASE}/detail?subjectId=${encodeURIComponent(subjectId)}`, {
        headers: {
          'User-Agent': WEB_USER_AGENT,
          Referer: 'https://moviebox.ph/',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(10000),
      });
      const xUser = resp.headers.get('x-user');
      if (xUser) {
        try {
          const parsed = JSON.parse(xUser) as { token?: string };
          if (parsed.token) {
            this.bearerToken = parsed.token;
            this.tokenFetchedAt = Date.now();
          }
        } catch {
          // Ignore malformed x-user
        }
      }
      if (!resp.ok) return null;
      const json = (await resp.json()) as {
        data?: {
          subject?: Record<string, unknown>;
          detailPath?: string;
          resource?: { seasons?: Array<{ se?: number; maxEp?: number; resolutions?: unknown[] }> };
        };
      };
      const slug = (
        (typeof json.data?.subject?.detailPath === 'string' ? json.data.subject.detailPath : '') ||
        json.data?.detailPath ||
        ''
      ).trim();
      if (slug && SAFE_DETAIL_PATH_REGEX.test(slug)) {
        this.rememberDetailPath(subjectId, slug);
      }
      return json.data || null;
    } catch {
      return null;
    }
  }

  private async fetchWebDetailPath(subjectId: string): Promise<string> {
    const cached = this.detailPathIndex.get(subjectId);
    if (cached) return cached;
    const data = await this.fetchWebDetailData(subjectId);
    const slug = (
      (typeof data?.subject?.detailPath === 'string' ? data.subject.detailPath : '') ||
      data?.detailPath ||
      ''
    ).trim();
    return slug && SAFE_DETAIL_PATH_REGEX.test(slug) ? slug : '';
  }

  private normalizeSubject(sub: Record<string, unknown>) {
    const coverObj = sub.cover as { url?: string } | undefined;
    const subjectType = Number(sub.subjectType ?? 1);
    const releaseDate = typeof sub.releaseDate === 'string' ? sub.releaseDate : null;
    const subjectId = String(sub.subjectId ?? '');
    const detailPath = typeof sub.detailPath === 'string' ? sub.detailPath : null;
    this.rememberDetailPath(subjectId, detailPath);
    return {
      subject_id: subjectId,
      title: String(sub.title ?? 'Untitled'),
      type: subjectType === 1 ? 'Movie' : subjectType === 2 ? 'Series' : 'Other',
      subject_type: subjectType,
      release_date: releaseDate,
      year: releaseDate ? releaseDate.slice(0, 4) : null,
      imdb_rating: sub.imdbRatingValue ? String(sub.imdbRatingValue) : null,
      genre: typeof sub.genre === 'string' ? sub.genre : null,
      country: typeof sub.countryName === 'string' ? sub.countryName : null,
      cover: isSafeHttpsUrl(coverObj?.url),
      detail_path: detailPath,
      language: typeof sub.language === 'string' ? sub.language : null,
      duration: typeof sub.duration === 'number' ? sub.duration : null,
    };
  }

  async search(query: string, page = 1, perPage = 20) {
    const cacheKey = `search:${query.toLowerCase()}:${page}:${perPage}`;
    const cached = getCached<ReturnType<MovieBoxEngine['normalizeSubject']>[]>(cacheKey);
    if (cached) return cached;

    let rawItems: Array<Record<string, unknown>> = [];

    // Try unblocked web-BFF search first (works on Vercel & Cloud Run)
    try {
      const token = await this.bootstrapToken();
      const resp = await fetch(`${API_BASE}/subject/search`, {
        method: 'POST',
        headers: {
          'User-Agent': WEB_USER_AGENT,
          Referer: 'https://moviebox.ph/',
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ keyword: query, page, perPage, subjectType: 0 }),
        signal: AbortSignal.timeout(15000),
      });
      if (resp.ok) {
        const json = (await resp.json()) as {
          data?: { items?: Array<Record<string, unknown>>; list?: Array<Record<string, unknown>> };
        };
        rawItems = json.data?.items || json.data?.list || [];
      }
    } catch {
      // Fallback to native search below
    }

    if (rawItems.length === 0) {
      const json = await this.nativeRequest<{
        data?: { items?: Array<Record<string, unknown>>; list?: Array<Record<string, unknown>> };
      }>('POST', '/wefeed-mobile-bff/subject-api/search', {
        keyword: query,
        page,
        perPage,
      });
      rawItems = json.data?.items || json.data?.list || [];
    }

    const results = rawItems
      .map((item) => {
        const sub = (item.subject && typeof item.subject === 'object'
          ? item.subject
          : item) as Record<string, unknown>;
        return this.normalizeSubject(sub);
      })
      .filter((s) => s.subject_id && (s.subject_type === 1 || s.subject_type === 2));

    setCached(cacheKey, results, CACHE_TTL.LIST);
    return results;
  }

  async suggest(query: string) {
    const cacheKey = `suggest:${query.toLowerCase()}`;
    const cached = getCached<Array<{ title: string; slug: string | null; subject_id: string; type: string | null }>>(cacheKey);
    if (cached) return cached;

    try {
      const resp = await fetch(`${API_BASE}/subject/search-suggest`, {
        method: 'POST',
        headers: {
          'User-Agent': WEB_USER_AGENT,
          Referer: 'https://moviebox.ph/',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ keyword: query, perPage: 10 }),
        signal: AbortSignal.timeout(15000),
      });
      if (!resp.ok) return [];
      const json = (await resp.json()) as {
        data?: { items?: Array<Record<string, unknown>> };
      };
      const items = json.data?.items || [];
      const suggestions = items
        .map((item) => {
          const sub = (item.subject && typeof item.subject === 'object'
            ? item.subject
            : {}) as Record<string, unknown>;
          const title = String(sub.title || item.word || item.title || '').trim();
          const subjectId = String(sub.subjectId || item.subjectId || '').trim();
          const slug =
            typeof (sub.detailPath || item.detailPath) === 'string'
              ? String(sub.detailPath || item.detailPath)
              : null;
          const safeSid = /^\d+$/.test(subjectId) ? subjectId : '';
          this.rememberDetailPath(safeSid, slug);
          return {
            title,
            slug,
            subject_id: safeSid,
            type:
              sub.subjectType === 1
                ? 'Movie'
                : sub.subjectType === 2
                ? 'Series'
                : null,
          };
        })
        .filter((s) => Boolean(s.title));
      setCached(cacheKey, suggestions, CACHE_TTL.LIST);
      return suggestions;
    } catch {
      return [];
    }
  }

  async getDetails(subjectId: string) {
    const cacheKey = `detail:${subjectId}`;
    const cached = getCached<Record<string, unknown>>(cacheKey);
    if (cached) return cached;

    let data: Record<string, unknown> = {};
    const webData = await this.fetchWebDetailData(subjectId);
    if (webData?.subject && typeof webData.subject === 'object') {
      data = webData.subject;
    } else {
      const json = await this.nativeRequest<{ data?: Record<string, unknown> }>(
        'GET',
        `/wefeed-mobile-bff/subject-api/get?subjectId=${encodeURIComponent(subjectId)}`
      );
      data = json.data || {};
    }

    const detailUrlStr = typeof data.detailUrl === 'string' ? data.detailUrl : '';
    const detailPathFromApi =
      typeof data.detailPath === 'string' && data.detailPath.trim()
        ? data.detailPath.trim()
        : detailUrlStr.includes('/')
        ? detailUrlStr.split('/').pop() || ''
        : detailUrlStr;
    const detailPath =
      detailPathFromApi ||
      this.detailPathIndex.get(subjectId) ||
      (await this.fetchWebDetailPath(subjectId));
    this.rememberDetailPath(subjectId, detailPath);
    const coverObj = data.cover as { url?: string } | undefined;
    const subjectType = Number(data.subjectType ?? 1);
    const rawDubs = Array.isArray(data.dubs) ? data.dubs : [];

    const detail = {
      subject_id: String(data.subjectId ?? subjectId),
      title: String(data.title ?? 'Untitled'),
      subject_type: subjectType,
      type: subjectType === 1 ? 'Movie' : 'Series',
      description: typeof data.description === 'string' ? data.description : null,
      release_date: typeof data.releaseDate === 'string' ? data.releaseDate : null,
      duration: typeof data.duration === 'number' ? data.duration : null,
      imdb_rating: data.imdbRatingValue ? String(data.imdbRatingValue) : null,
      genre: typeof data.genre === 'string' ? data.genre : null,
      country: typeof data.countryName === 'string' ? data.countryName : null,
      language: typeof data.language === 'string' ? data.language : null,
      cover: isSafeHttpsUrl(coverObj?.url),
      detail_path: detailPath,
      dubs: rawDubs
        .filter((d): d is Record<string, unknown> => Boolean(d && typeof d === 'object'))
        .map((d) => ({
          subject_id: String(d.subjectId ?? ''),
          lang_name: String(d.lanName || d.language || 'Unknown'),
          language: typeof d.language === 'string' ? d.language : null,
        }))
        .filter((d) => SAFE_SUBJECT_ID_REGEX.test(d.subject_id)),
    };

    setCached(cacheKey, detail, CACHE_TTL.DETAIL);
    return detail;
  }

  async getEpisodes(subjectId: string) {
    const cacheKey = `episodes:${subjectId}`;
    const cached = getCached<Array<{ season: number; episode_count: number; resolutions: unknown[] }>>(cacheKey);
    if (cached) return cached;

    let rawSeasons: Array<{ se?: number; maxEp?: number; resolutions?: unknown[] }> = [];
    const webData = await this.fetchWebDetailData(subjectId);
    if (webData?.resource && Array.isArray(webData.resource.seasons)) {
      rawSeasons = webData.resource.seasons;
    } else {
      const json = await this.nativeRequest<{
        data?: { seasons?: Array<{ se?: number; maxEp?: number; resolutions?: unknown[] }> };
      }>('GET', `/wefeed-mobile-bff/subject-api/season-info?subjectId=${encodeURIComponent(subjectId)}`);
      rawSeasons = json.data?.seasons || [];
    }

    const seasons = rawSeasons
      .map((s) => ({
        season: Number(s.se ?? 0),
        episode_count: Number(s.maxEp ?? 0),
        resolutions: Array.isArray(s.resolutions) ? s.resolutions : [],
      }))
      .filter((s) => s.season >= 1 && s.episode_count >= 1);

    setCached(cacheKey, seasons, CACHE_TTL.EPISODES);
    return seasons;
  }

  async getStreams(
    subjectId: string,
    season = 0,
    episode = 0,
    providedDetailPath = ''
  ): Promise<MovieBoxStreamItem[]> {
    let detailPath = providedDetailPath || this.detailPathIndex.get(subjectId) || '';
    if (detailPath) {
      this.rememberDetailPath(subjectId, detailPath);
    }
    const initialCacheKey = `streams:${subjectId}:${season}:${episode}:${detailPath}`;
    const cached = getCached<MovieBoxStreamItem[]>(initialCacheKey);
    if (cached && cached.some((s) => !s.is_stub)) return cached;

    if (!detailPath) {
      detailPath = await this.fetchWebDetailPath(subjectId);
    }
    if (!detailPath) {
      try {
        const detail = await this.getDetails(subjectId);
        detailPath = String(detail.detail_path || '');
      } catch {
        detailPath = '';
      }
    }

    const cacheKey = `streams:${subjectId}:${season}:${episode}:${detailPath}`;
    const cachedAfterResolve = getCached<MovieBoxStreamItem[]>(cacheKey);
    if (cachedAfterResolve && cachedAfterResolve.some((s) => !s.is_stub)) return cachedAfterResolve;

    const token = await this.bootstrapToken();
    const streams: MovieBoxStreamItem[] = [];
    const seenUrls = new Set<string>();

    for (const domain of WEB_DOMAINS) {
      const playUrl =
        `${domain}/wefeed-h5api-bff/subject/play?` +
        `subjectId=${encodeURIComponent(subjectId)}&se=${season}&ep=${episode}` +
        `&detailPath=${encodeURIComponent(detailPath)}` +
        `&streamSignType=1&supportCodecs%5Bhevc%5D=1&supportCodecs%5Bh264%5D=1`;
      const referer = `${domain}/movies/${encodeURIComponent(detailPath)}?id=${encodeURIComponent(subjectId)}&type=/movie/detail&detailSe=&detailEp=&lang=en`;
      try {
        const resp = await fetch(playUrl, {
          headers: {
            'User-Agent': WEB_USER_AGENT,
            Referer: referer,
            Accept: 'application/json',
            'x-client-info': '{"timezone":"Asia/Calcutta"}',
            'x-request-lang': 'en',
            'x-vip-restrict': '0',
            'x-no-high-risk-restrict': '0',
            'x-source': 'moviebox',
            Authorization: `Bearer ${token}`,
          },
          signal: AbortSignal.timeout(12000),
        });
        if (!resp.ok) continue;

        const json = (await resp.json().catch(() => ({}))) as {
          data?: {
            streams?: Array<Record<string, unknown>>;
            dash?: Array<Record<string, unknown>>;
          };
        };
        const rawStreams = json.data?.streams || [];
        const rawDash = json.data?.dash || [];

        if (rawStreams.length === 0 && rawDash.length === 0) continue;

        for (const st of rawStreams) {
          this.rememberStreamId(subjectId, season, episode, st.id);
          const safeUrl = isSafeHttpsUrl(st.url);
          if (!safeUrl || seenUrls.has(safeUrl)) continue;
          seenUrls.add(safeUrl);
          const resStr = String(st.resolutions || 'unknown');
          const qualityVal = parseQualityValue(resStr);
          const sizeBytes = Number(st.size || 0);
          const sizeMb = sizeBytes > 0 ? Math.round((sizeBytes / (1024 * 1024)) * 10) / 10 : 0;
          streams.push({
            source: `Web CDN (${new URL(domain).hostname})`,
            format: String(st.format || 'MP4'),
            quality: qualityVal ? `${qualityVal}p` : resStr,
            quality_value: qualityVal,
            resolution_tag: resStr,
            url: safeUrl,
            size_mb: sizeMb,
            codec: typeof st.codecName === 'string' ? st.codecName : null,
            duration_sec: typeof st.duration === 'number' ? st.duration : null,
            is_stub: sizeBytes > 0 && sizeBytes < 2 * 1024 * 1024,
          });
        }

        for (const d of rawDash) {
          const cookie = typeof d.signCookie === 'string' ? d.signCookie : null;
          const decodedUrl = extractPolicyResource(cookie);
          const rawUrl = isSafeHttpsUrl(d.url);
          const finalUrl = isSafeHttpsUrl(decodedUrl) || rawUrl;
          if (!finalUrl || seenUrls.has(finalUrl)) continue;
          seenUrls.add(finalUrl);
          const resTag = String(d.resolutions || 'adaptive');
          streams.push({
            source: `Web DASH (${new URL(domain).hostname})`,
            format: 'DASH',
            quality: resTag.includes('1080') ? '1080p (Adaptive)' : 'Adaptive',
            quality_value: resTag.includes('1080') ? 1080 : 999,
            resolution_tag: resTag,
            url: finalUrl,
            size_mb: 0,
            codec: 'hevc/h264',
            duration_sec: null,
            is_stub: false,
            decoded_policy_url: decodedUrl,
            has_sign_cookie: Boolean(cookie),
          });
        }
        break;
      } catch {
        continue;
      }
    }

    // Native play-info check (skip known placeholder/stub hash)
    try {
      const nativeJson = await this.nativeRequest<{
        data?: { streams?: Array<Record<string, unknown>> };
      }>(
        'GET',
        `/wefeed-mobile-bff/subject-api/play-info?subjectId=${encodeURIComponent(subjectId)}&se=${season}&ep=${episode}`
      );
      for (const st of nativeJson.data?.streams || []) {
        const rawUrl = isSafeHttpsUrl(st.url);
        if (!rawUrl || rawUrl.includes(KNOWN_STUB_MARKER)) continue;
        const cookie = typeof st.signCookie === 'string' ? st.signCookie : null;
        const decodedUrl = extractPolicyResource(cookie);
        const finalUrl = isSafeHttpsUrl(decodedUrl) || rawUrl;
        if (seenUrls.has(finalUrl)) continue;
        seenUrls.add(finalUrl);
        const resStr = String(st.resolutions || '');
        const qualityVal = parseQualityValue(resStr);
        const sizeBytes = Number(st.size || 0);
        const sizeMb = sizeBytes > 0 ? Math.round((sizeBytes / (1024 * 1024)) * 10) / 10 : 0;
        const isStub = sizeBytes > 0 && sizeBytes < 2 * 1024 * 1024;
        streams.push({
          source: isStub ? 'Mobile Native (Stub Clip)' : 'Mobile Native CDN',
          format: decodedUrl || finalUrl.includes('.mpd') ? 'DASH' : String(st.format || 'MP4'),
          quality: qualityVal ? `${qualityVal}p` : resStr || 'Default',
          quality_value: isStub ? -1 : qualityVal,
          resolution_tag: resStr,
          url: finalUrl,
          size_mb: sizeMb,
          codec: typeof st.codecName === 'string' ? st.codecName : null,
          duration_sec: typeof st.duration === 'number' ? st.duration : null,
          is_stub: isStub,
          decoded_policy_url: decodedUrl,
          has_sign_cookie: Boolean(cookie),
        });
      }
    } catch {
      // Keep web streams if native call fails
    }

    // Prefer full MP4 streams sorted descending, then DASH, stubs last
    streams.sort((a, b) => {
      if (a.is_stub !== b.is_stub) return a.is_stub ? 1 : -1;
      if (a.format === 'MP4' && b.format !== 'MP4') return -1;
      if (a.format !== 'MP4' && b.format === 'MP4') return 1;
      return b.quality_value - a.quality_value;
    });

    // Safety fallback: if a caller requested se=1&ep=1 for a movie (or se=0&ep=0 for a series)
    // and got no full streams, retry with the alternate coordinates once.
    if (!streams.some((s) => !s.is_stub)) {
      const altSe = season === 0 && episode === 0 ? 1 : season === 1 && episode === 1 ? 0 : null;
      const altEp = altSe !== null ? altSe : null;
      if (altSe !== null && altEp !== null) {
        const retryStreams = await this.getStreamsWithCoordinates(
          subjectId,
          altSe,
          altEp,
          detailPath
        );
        if (retryStreams.some((s) => !s.is_stub)) {
          setCached(cacheKey, retryStreams, CACHE_TTL.STREAMS);
          return retryStreams;
        }
      }
      return streams;
    }

    setCached(cacheKey, streams, CACHE_TTL.STREAMS);
    return streams;
  }

  private async getStreamsWithCoordinates(
    subjectId: string,
    season: number,
    episode: number,
    detailPath: string
  ): Promise<MovieBoxStreamItem[]> {
    const cacheKey = `streams:${subjectId}:${season}:${episode}:${detailPath}`;
    const cached = getCached<MovieBoxStreamItem[]>(cacheKey);
    if (cached && cached.some((s) => !s.is_stub)) return cached;

    const token = await this.bootstrapToken();
    const out: MovieBoxStreamItem[] = [];
    const seen = new Set<string>();
    for (const domain of WEB_DOMAINS) {
      const playUrl =
        `${domain}/wefeed-h5api-bff/subject/play?` +
        `subjectId=${encodeURIComponent(subjectId)}&se=${season}&ep=${episode}` +
        `&detailPath=${encodeURIComponent(detailPath)}` +
        `&streamSignType=1&supportCodecs%5Bhevc%5D=1&supportCodecs%5Bh264%5D=1`;
      const referer = `${domain}/movies/${encodeURIComponent(detailPath)}?id=${encodeURIComponent(subjectId)}&type=/movie/detail&detailSe=&detailEp=&lang=en`;
      try {
        const resp = await fetch(playUrl, {
          headers: {
            'User-Agent': WEB_USER_AGENT,
            Referer: referer,
            Accept: 'application/json',
            'x-client-info': '{"timezone":"Asia/Calcutta"}',
            'x-request-lang': 'en',
            'x-vip-restrict': '0',
            'x-no-high-risk-restrict': '0',
            'x-source': 'moviebox',
            Authorization: `Bearer ${token}`,
          },
          signal: AbortSignal.timeout(12000),
        });
        if (!resp.ok) continue;
        const json = (await resp.json().catch(() => ({}))) as {
          data?: { streams?: Array<Record<string, unknown>> };
        };
        const rawStreams = json.data?.streams || [];
        if (rawStreams.length === 0) continue;
        for (const st of rawStreams) {
          this.rememberStreamId(subjectId, season, episode, st.id);
          const safeUrl = isSafeHttpsUrl(st.url);
          if (!safeUrl || seen.has(safeUrl)) continue;
          seen.add(safeUrl);
          const resStr = String(st.resolutions || 'unknown');
          const qualityVal = parseQualityValue(resStr);
          const sizeBytes = Number(st.size || 0);
          const sizeMb = sizeBytes > 0 ? Math.round((sizeBytes / (1024 * 1024)) * 10) / 10 : 0;
          out.push({
            source: `Web CDN (${new URL(domain).hostname})`,
            format: String(st.format || 'MP4'),
            quality: qualityVal ? `${qualityVal}p` : resStr,
            quality_value: qualityVal,
            resolution_tag: resStr,
            url: safeUrl,
            size_mb: sizeMb,
            codec: typeof st.codecName === 'string' ? st.codecName : null,
            duration_sec: typeof st.duration === 'number' ? st.duration : null,
            is_stub: sizeBytes > 0 && sizeBytes < 2 * 1024 * 1024,
          });
        }
        break;
      } catch {
        continue;
      }
    }
    out.sort((a, b) => {
      if (a.is_stub !== b.is_stub) return a.is_stub ? 1 : -1;
      return b.quality_value - a.quality_value;
    });
    if (out.some((s) => !s.is_stub)) {
      setCached(cacheKey, out, CACHE_TTL.STREAMS);
    }
    return out;
  }

  async getSubtitles(
    subjectId: string,
    season = 0,
    episode = 0,
    providedStreamId?: string
  ): Promise<MovieBoxCaptionItem[]> {
    const cacheKey = `caps:${subjectId}:${season}:${episode}:${providedStreamId || ''}`;
    const cached = getCached<MovieBoxCaptionItem[]>(cacheKey);
    if (cached) return cached;

    let streamId = providedStreamId && /^\d+$/.test(providedStreamId) ? providedStreamId : '';
    if (!streamId) {
      streamId = this.streamIdIndex.get(`${subjectId}:${season}:${episode}`) || '';
    }

    if (!streamId) {
      const detailPath =
        this.detailPathIndex.get(subjectId) || (await this.fetchWebDetailPath(subjectId));
      if (detailPath) {
        const token = await this.bootstrapToken().catch(() => '');
        for (const domain of WEB_DOMAINS) {
          try {
            const playUrl =
              `${domain}/wefeed-h5api-bff/subject/play?` +
              `subjectId=${encodeURIComponent(subjectId)}&se=${season}&ep=${episode}` +
              `&detailPath=${encodeURIComponent(detailPath)}` +
              `&streamSignType=1&supportCodecs%5Bhevc%5D=1&supportCodecs%5Bh264%5D=1`;
            const headers: Record<string, string> = {
              'User-Agent': WEB_USER_AGENT,
              Referer: `${domain}/movies/${encodeURIComponent(detailPath)}?id=${encodeURIComponent(subjectId)}&type=/movie/detail&detailSe=&detailEp=&lang=en`,
              Accept: 'application/json',
              'x-client-info': '{"timezone":"Asia/Calcutta"}',
              'x-request-lang': 'en',
              'x-source': 'moviebox',
            };
            if (token) headers.Authorization = `Bearer ${token}`;
            const resp = await fetch(playUrl, {
              headers,
              signal: AbortSignal.timeout(10000),
            });
            if (!resp.ok) continue;
            const json = (await resp.json().catch(() => ({}))) as {
              data?: { streams?: Array<{ id?: string | number }> };
            };
            const firstId = json.data?.streams?.[0]?.id;
            if (firstId && /^\d+$/.test(String(firstId))) {
              streamId = String(firstId);
              this.rememberStreamId(subjectId, season, episode, streamId);
              break;
            }
          } catch {
            continue;
          }
        }
      }
    }

    if (!streamId) {
      try {
        const nativeJson = await this.nativeRequest<{
          data?: { streams?: Array<{ id?: string | number }> };
        }>(
          'GET',
          `/wefeed-mobile-bff/subject-api/play-info?subjectId=${encodeURIComponent(subjectId)}&se=${season}&ep=${episode}`
        );
        const firstId = nativeJson.data?.streams?.[0]?.id;
        if (firstId) streamId = String(firstId);
      } catch {
        // Proceed with fallback resourceId=0
      }
    }

    const subs: MovieBoxCaptionItem[] = [];
    const seenUrls = new Set<string>();
    const addSub = (item: Record<string, unknown>) => {
      const safeUrl = isSafeHttpsUrl(item.url);
      if (!safeUrl) return;
      const code = String(item.lan || '');
      let dedupeKey = safeUrl;
      try {
        dedupeKey = `${code}:${new URL(safeUrl).pathname}`;
      } catch {
        dedupeKey = safeUrl;
      }
      if (seenUrls.has(dedupeKey)) return;
      seenUrls.add(dedupeKey);
      subs.push({
        id: String(item.id ?? subs.length),
        language: String(item.lanName || item.language || 'English'),
        code,
        url: safeUrl,
        size: typeof item.size === 'number' ? item.size : Number(item.size || 0) || null,
      });
    };

    // Try unblocked web-BFF captions endpoint first (returns live cacdn.hakunaymatata.com SRTs)
    if (streamId) {
      for (const domain of WEB_DOMAINS) {
        try {
          const capUrl =
            `${domain}/wefeed-h5api-bff/subject/caption?format=MP4` +
            `&id=${encodeURIComponent(streamId)}&subjectId=${encodeURIComponent(subjectId)}`;
          const resp = await fetch(capUrl, {
            headers: {
              'User-Agent': WEB_USER_AGENT,
              Referer: `${domain}/`,
              Accept: 'application/json',
            },
            signal: AbortSignal.timeout(10000),
          });
          if (!resp.ok) continue;
          const json = (await resp.json().catch(() => ({}))) as {
            data?: { captions?: unknown[] };
          };
          const list = Array.isArray(json.data?.captions) ? json.data.captions : [];
          for (const item of list) {
            if (item && typeof item === 'object') addSub(item as Record<string, unknown>);
          }
          if (subs.length > 0) break;
        } catch {
          continue;
        }
      }
    }

    if (subs.length === 0 && streamId) {
      try {
        const json = await this.nativeRequest<{ data?: unknown }>(
          'GET',
          `/wefeed-mobile-bff/subject-api/get-stream-captions?subjectId=${encodeURIComponent(subjectId)}&streamId=${encodeURIComponent(streamId)}`
        );
        const d = json.data;
        const list = Array.isArray(d)
          ? d
          : ((d as Record<string, unknown> | undefined)?.extCaptions as unknown[]) ||
            ((d as Record<string, unknown> | undefined)?.captions as unknown[]) ||
            [];
        for (const item of list) {
          if (item && typeof item === 'object') addSub(item as Record<string, unknown>);
        }
      } catch {
        // Fallback to ext captions
      }
    }

    if (subs.length === 0) {
      try {
        const resId = streamId || '0';
        const json = await this.nativeRequest<{ data?: unknown }>(
          'GET',
          `/wefeed-mobile-bff/subject-api/get-ext-captions?subjectId=${encodeURIComponent(subjectId)}&resourceId=${encodeURIComponent(resId)}&episode=${episode}`
        );
        const d = json.data;
        const list = Array.isArray(d)
          ? d
          : ((d as Record<string, unknown> | undefined)?.extCaptions as unknown[]) ||
            ((d as Record<string, unknown> | undefined)?.captions as unknown[]) ||
            [];
        for (const item of list) {
          if (item && typeof item === 'object') addSub(item as Record<string, unknown>);
        }
      } catch {
        // Captions optional
      }
    }

    const checks = await Promise.all(
      subs.map(async (cap) => {
        try {
          const parsed = isAllowedSubtitleHost(cap.url);
          if (!parsed) return null;
          const head = await fetch(parsed.toString(), {
            method: 'HEAD',
            redirect: 'manual',
            signal: AbortSignal.timeout(3000),
          });
          if (head.status === 404 || head.status === 403 || head.status === 410) {
            return null;
          }
          return cap;
        } catch {
          return cap;
        }
      })
    );
    const liveSubs = checks.filter((c): c is MovieBoxCaptionItem => c !== null);

    setCached(cacheKey, liveSubs, CACHE_TTL.CAPTIONS);
    return liveSubs;
  }

  async getFilteredCatalog(
    channelId: 1 | 2,
    page = 1,
    perPage = 24,
    sort = 'RECOMMEND',
    genre = 'ALL',
    country = 'ALL',
    year = 'ALL',
    language = 'ALL'
  ) {
    const safeSort = ['RECOMMEND', 'HOTTEST', 'LATEST', 'RATING'].includes(sort)
      ? sort
      : 'RECOMMEND';
    const safeFilterVal = (val: string, maxLen = 40): string => {
      const cleaned = val.trim();
      if (!cleaned || cleaned.toUpperCase() === 'ALL') return 'ALL';
      return /^[a-zA-Z0-9\s\-&/().]+$/.test(cleaned) && cleaned.length <= maxLen
        ? cleaned
        : 'ALL';
    };
    const safeGenre = safeFilterVal(genre);
    const safeCountry = safeFilterVal(country);
    const safeYear = safeFilterVal(year, 12);
    const safeLanguage = safeFilterVal(language);
    const cacheKey = `filter:${channelId}:${page}:${perPage}:${safeSort}:${safeGenre}:${safeCountry}:${safeYear}:${safeLanguage}`;
    const cached = getCached<{
      page: number;
      per_page: number;
      total: number;
      items: ReturnType<MovieBoxEngine['normalizeSubject']>[];
    }>(cacheKey);
    if (cached) return cached;

    const safeSortMap: Record<string, string> = {
      RECOMMEND: 'ForYou',
      HOTTEST: 'Hottest',
      LATEST: 'Latest',
      RATING: 'Rating',
    };
    const upstreamSort = safeSortMap[safeSort] || 'ForYou';

    const countryAliasMap: Record<string, string> = {
      'south korea': 'Korea',
      korea: 'Korea',
      usa: 'United States',
      uk: 'United Kingdom',
    };
    let upstreamCountry =
      safeCountry !== 'ALL'
        ? countryAliasMap[safeCountry.toLowerCase()] || safeCountry
        : 'All';

    // Upstream /subject/filter supports `classify` for Hindi/French dubs and country for regional languages
    let upstreamClassify = 'All';
    if (safeLanguage !== 'ALL') {
      const langLower = safeLanguage.toLowerCase();
      if (langLower === 'hindi') {
        upstreamClassify = 'Hindi dub';
      } else if (langLower === 'french') {
        upstreamClassify = 'French dub';
      } else if (upstreamCountry === 'All') {
        const languageCountryFallback: Record<string, string> = {
          english: 'United States',
          korean: 'Korea',
          japanese: 'Japan',
          chinese: 'China',
          spanish: 'Spain',
          german: 'Germany',
        };
        upstreamCountry = languageCountryFallback[langLower] || 'All';
      }
    }

    const requestBody: Record<string, unknown> = {
      channelId,
      sort: upstreamSort,
      page,
      perPage,
    };
    if (safeGenre !== 'ALL') requestBody.genre = safeGenre;
    if (upstreamCountry !== 'All') requestBody.country = upstreamCountry;
    if (safeYear !== 'ALL') requestBody.year = safeYear;
    if (upstreamClassify !== 'All') requestBody.classify = upstreamClassify;

    let resp: Response | null = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        resp = await fetch(`${API_BASE}/subject/filter`, {
          method: 'POST',
          headers: {
            'User-Agent': WEB_USER_AGENT,
            Referer: 'https://moviebox.ph/',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(requestBody),
          signal: AbortSignal.timeout(20000),
        });
        if (resp.ok || ![502, 503, 504].includes(resp.status) || attempt === 1) {
          break;
        }
      } catch (err) {
        if (attempt === 1) throw err;
      }
      await new Promise((r) => setTimeout(r, 350));
    }

    if (!resp || !resp.ok) {
      throw new Error(`MovieBox filter API returned HTTP ${resp?.status ?? 502}`);
    }

    const json = (await resp.json()) as {
      data?: {
        items?: Array<Record<string, unknown>>;
        subjects?: Array<Record<string, unknown>>;
        pager?: { totalCount?: number };
      };
    };

    const raw = json.data?.items || json.data?.subjects || [];
    const seenIds = new Set<string>();
    const items = raw
      .map((s) => this.normalizeSubject(s))
      .filter((s) => {
        if (!s.subject_id || seenIds.has(s.subject_id)) return false;
        const typeMatch = channelId === 1 ? s.subject_type === 1 : s.subject_type === 2;
        if (!typeMatch) return false;
        seenIds.add(s.subject_id);
        return true;
      });

    const result = {
      page,
      per_page: perPage,
      total: json.data?.pager?.totalCount || items.length,
      items,
    };

    setCached(cacheKey, result, CACHE_TTL.LIST);
    return result;
  }

  async getHome() {
    const cacheKey = 'home:moviebox';
    const cached = getCached<{
      banners: ReturnType<MovieBoxEngine['normalizeSubject']>[];
      sections: Array<{ title: string; items: ReturnType<MovieBoxEngine['normalizeSubject']>[] }>;
    }>(cacheKey);
    if (cached) return cached;

    let resp: Response | null = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        resp = await fetch(`${API_BASE}/home?host=moviebox.ph`, {
          headers: {
            'User-Agent': WEB_USER_AGENT,
            Referer: 'https://moviebox.ph/',
          },
          signal: AbortSignal.timeout(20000),
        });
        if (resp.ok || ![502, 503, 504].includes(resp.status) || attempt === 1) {
          break;
        }
      } catch (err) {
        if (attempt === 1) throw err;
      }
      await new Promise((r) => setTimeout(r, 350));
    }

    if (!resp || !resp.ok) {
      throw new Error(`MovieBox home API returned HTTP ${resp?.status ?? 502}`);
    }

    const json = (await resp.json()) as {
      data?: {
        operatingList?: Array<{
          type?: string;
          title?: string;
          subjects?: Array<Record<string, unknown>>;
          banner?: { items?: Array<Record<string, unknown>> };
        }>;
      };
    };

    const opList = json.data?.operatingList || [];
    const banners: ReturnType<MovieBoxEngine['normalizeSubject']>[] = [];
    const seenBannerIds = new Set<string>();
    const sectionMap = new Map<
      string,
      {
        title: string;
        items: ReturnType<MovieBoxEngine['normalizeSubject']>[];
        seenIds: Set<string>;
      }
    >();

    for (const op of opList) {
      if (op.type === 'BANNER' && Array.isArray(op.banner?.items)) {
        for (const b of op.banner.items) {
          const sub = (b.subject && typeof b.subject === 'object'
            ? b.subject
            : b) as Record<string, unknown>;
          const normalized = this.normalizeSubject(sub);
          const bannerImg = b.image as { url?: string } | undefined;
          const bannerUrl = isSafeHttpsUrl(bannerImg?.url);
          if (
            normalized.subject_id &&
            !seenBannerIds.has(normalized.subject_id) &&
            (normalized.subject_type === 1 || normalized.subject_type === 2)
          ) {
            seenBannerIds.add(normalized.subject_id);
            banners.push({
              ...normalized,
              banner_image: bannerUrl,
            } as ReturnType<MovieBoxEngine['normalizeSubject']> & { banner_image: string | null });
          }
        }
      } else if (op.type === 'SUBJECTS_MOVIE' && Array.isArray(op.subjects) && op.subjects.length > 0) {
        const cleanTitle = String(op.title || 'Featured').trim();
        const key = cleanTitle.toLowerCase();
        let entry = sectionMap.get(key);
        if (!entry) {
          entry = { title: cleanTitle, items: [], seenIds: new Set<string>() };
          sectionMap.set(key, entry);
        }
        for (const s of op.subjects) {
          const norm = this.normalizeSubject(s);
          if (
            norm.subject_id &&
            (norm.subject_type === 1 || norm.subject_type === 2) &&
            !entry.seenIds.has(norm.subject_id)
          ) {
            entry.seenIds.add(norm.subject_id);
            entry.items.push(norm);
          }
        }
      }
    }

    const sections = Array.from(sectionMap.values())
      .filter((s) => s.items.length > 0)
      .map(({ title, items }) => ({ title, items }));

    const result = { banners: banners.slice(0, 10), sections };
    setCached(cacheKey, result, CACHE_TTL.HOME);
    return result;
  }
}

const engine = new MovieBoxEngine();

function parsePositiveInt(raw: unknown, fallback: number, max: number): number {
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.min(max, n);
}

export function createApiApp(): express.Express {
  const app = express();
  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, api: 'MovieBox 2.5.0' });
  });

  app.get('/api/moviebox/status', async (_req, res) => {
    try {
      await engine.bootstrapToken();
      res.json({ ok: true, version: '2.5.0' });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to connect to MovieBox upstream',
      });
    }
  });

  app.get('/api/moviebox/home', async (_req, res) => {
    try {
      const data = await engine.getHome();
      res.json(data);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to load MovieBox home feed',
      });
    }
  });

  app.get('/api/moviebox/movies', async (req, res) => {
    const page = Math.max(1, parsePositiveInt(req.query.page, 1, 200));
    const perPage = Math.max(1, parsePositiveInt(req.query.per_page, 24, 50));
    const sort = String(req.query.sort || 'RECOMMEND').toUpperCase();
    const genre = String(req.query.genre || 'ALL');
    const country = String(req.query.country || 'ALL');
    const year = String(req.query.year || 'ALL');
    const language = String(req.query.language || 'ALL');
    try {
      const data = await engine.getFilteredCatalog(1, page, perPage, sort, genre, country, year, language);
      res.json(data);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to load MovieBox movies',
      });
    }
  });

  app.get('/api/moviebox/tv-series', async (req, res) => {
    const page = Math.max(1, parsePositiveInt(req.query.page, 1, 200));
    const perPage = Math.max(1, parsePositiveInt(req.query.per_page, 24, 50));
    const sort = String(req.query.sort || 'RECOMMEND').toUpperCase();
    const genre = String(req.query.genre || 'ALL');
    const country = String(req.query.country || 'ALL');
    const year = String(req.query.year || 'ALL');
    const language = String(req.query.language || 'ALL');
    try {
      const data = await engine.getFilteredCatalog(2, page, perPage, sort, genre, country, year, language);
      res.json(data);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to load MovieBox TV series',
      });
    }
  });

  app.get('/api/moviebox/search', async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (!q) {
      res.status(400).json({ error: 'Query parameter q is required.' });
      return;
    }
    const page = Math.max(1, parsePositiveInt(req.query.page, 1, 100));
    const perPage = Math.max(1, parsePositiveInt(req.query.per_page, 20, 20));
    try {
      const results = await engine.search(q, page, perPage);
      res.json({ query: q, page, count: results.length, results });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Search failed',
      });
    }
  });

  app.get('/api/moviebox/search/suggest', async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (q.length < 2) {
      res.json({ suggestions: [] });
      return;
    }
    const suggestions = await engine.suggest(q);
    res.json({ suggestions });
  });

  app.get('/api/moviebox/detail/:subjectId', async (req, res) => {
    const subjectId = req.params.subjectId.trim();
    if (!SAFE_SUBJECT_ID_REGEX.test(subjectId)) {
      res.status(400).json({ error: 'Invalid numeric subject_id.' });
      return;
    }
    try {
      const detail = await engine.getDetails(subjectId);
      res.json(detail);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to load title details',
      });
    }
  });

  app.get('/api/moviebox/episodes/:subjectId', async (req, res) => {
    const subjectId = req.params.subjectId.trim();
    if (!SAFE_SUBJECT_ID_REGEX.test(subjectId)) {
      res.status(400).json({ error: 'Invalid numeric subject_id.' });
      return;
    }
    try {
      const seasons = await engine.getEpisodes(subjectId);
      res.json({ subject_id: subjectId, seasons });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to load episodes',
      });
    }
  });

  const handleGetStreams: express.RequestHandler = async (req, res) => {
    const subjectId = String(req.params.subjectId || '').trim();
    if (!SAFE_SUBJECT_ID_REGEX.test(subjectId)) {
      res.status(400).json({ error: 'Invalid numeric subject_id.' });
      return;
    }
    const se = parsePositiveInt(req.query.se, 0, 100);
    const ep = parsePositiveInt(req.query.ep, 0, 2000);
    const detailPath = String(req.query.detail_path || '').trim();
    if (!SAFE_DETAIL_PATH_REGEX.test(detailPath)) {
      res.status(400).json({ error: 'Invalid detail_path.' });
      return;
    }
    try {
      const streams = await engine.getStreams(subjectId, se, ep, detailPath);
      res.json({
        subject_id: subjectId,
        season: se,
        episode: ep,
        count: streams.length,
        streams,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to resolve streams',
      });
    }
  };

  const handleGetCaptions: express.RequestHandler = async (req, res) => {
    const subjectId = String(req.params.subjectId || '').trim();
    if (!SAFE_SUBJECT_ID_REGEX.test(subjectId)) {
      res.status(400).json({ error: 'Invalid numeric subject_id.' });
      return;
    }
    const se = parsePositiveInt(req.query.se, 0, 100);
    const ep = parsePositiveInt(req.query.ep, 0, 2000);
    const streamId = typeof req.query.stream_id === 'string' ? req.query.stream_id.trim() : undefined;
    try {
      const captions = await engine.getSubtitles(subjectId, se, ep, streamId);
      res.json({
        subject_id: subjectId,
        season: se,
        episode: ep,
        count: captions.length,
        captions,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to fetch subtitles',
      });
    }
  };

  app.get('/api/moviebox/stream/:subjectId', handleGetStreams);
  app.get('/api/moviebox/stream/:subjectId/captions', handleGetCaptions);

  // Spec-compatible aliases for direct JSON testing
  app.get('/api/stream/:subjectId', handleGetStreams);
  app.get('/api/stream/:subjectId/captions', handleGetCaptions);

  // Strict SSRF-allowlisted SRT -> WebVTT subtitle converter proxy
  app.get('/api/moviebox/subtitle', async (req, res) => {
    const rawUrl = String(req.query.url || '').trim();
    const offset = Number(req.query.offset || 0);
    const parsed = isAllowedSubtitleHost(rawUrl);
    if (!parsed) {
      res.status(400).json({ error: 'Disallowed subtitle host or URL.' });
      return;
    }
    const safeOffset = Number.isFinite(offset) ? Math.max(-15, Math.min(15, offset)) : 0;
    const key = parsed.toString();

    try {
      let baseVtt: string | undefined;
      const cached = vttCache.get(key);
      if (cached && cached.expiresAt > Date.now()) {
        baseVtt = cached.value;
      } else {
        let currentUrl = key;
        let upstream: Response | null = null;
        for (let hop = 0; hop < 4; hop += 1) {
          const resp = await fetch(currentUrl, {
            redirect: 'manual',
            signal: AbortSignal.timeout(15000),
          });
          if (resp.status >= 300 && resp.status < 400) {
            const loc = resp.headers.get('location');
            if (!loc) {
              res.status(502).json({ error: 'Upstream subtitle redirect missing location header.' });
              return;
            }
            const nextParsed = isAllowedSubtitleHost(new URL(loc, currentUrl).toString());
            if (!nextParsed) {
              res.status(400).json({ error: 'Disallowed subtitle redirect target.' });
              return;
            }
            currentUrl = nextParsed.toString();
            continue;
          }
          upstream = resp;
          break;
        }
        if (!upstream || !upstream.ok) {
          const status = upstream?.status === 404 ? 404 : 502;
          res.status(status).json({
            error: upstream
              ? `Subtitle upstream returned HTTP ${upstream.status}.`
              : 'Subtitle upstream unreachable.',
          });
          return;
        }
        const text = await upstream.text();
        baseVtt = text.trimStart().startsWith('WEBVTT') ? text : srtToVtt(text);
        if (vttCache.size > 200) {
          const oldest = vttCache.keys().next().value;
          if (oldest) vttCache.delete(oldest);
        }
        vttCache.set(key, { value: baseVtt, expiresAt: Date.now() + CACHE_TTL.VTT });
      }

      const output = safeOffset !== 0 ? shiftVttTimestamps(baseVtt, safeOffset) : baseVtt;
      res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=1800');
      res.send(output);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to fetch subtitle track.',
      });
    }
  });

  // Strict SSRF-allowlisted video byte-range streaming proxy
  // bcdnxw.hakunaymatata.com returns HTTP 429 without an authorized MovieBox web Referer,
  // and nginx returns HTTP 426 Forbidden when requests originate from blocked cloud/datacenter IPs.
  const VIDEO_REFERERS = [
    'https://123moviesfree.club/',
    'https://movieboxhd.net/',
    'https://movie-box.co/',
    'https://movieboxonline.net/',
    'https://netnaija.film/',
  ];
  const VIDEO_UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

  function sendUpstreamVideoError(
    res: express.Response,
    status: number,
    host: string,
    action: 'stream' | 'download'
  ): void {
    const safeStatus = status >= 400 && status < 600 ? status : 502;
    let message: string;
    if (safeStatus === 426 || safeStatus === 428) {
      message = `MovieBox's video CDN (${host}) blocked this server's request (HTTP ${safeStatus} Forbidden). Their media servers block cloud/datacenter IPs (such as Vercel and AI Studio). Copy the stream link to open it in an external player with the MovieBox Referer, or run the server from a non-datacenter network.`;
    } else if (safeStatus === 429) {
      message = `MovieBox's video CDN (${host}) rejected the request (HTTP 429 hotlink/rate limit). Try refreshing the title or copying the stream link.`;
    } else if (safeStatus === 403 || safeStatus === 410 || safeStatus === 404) {
      message = `MovieBox's video CDN (${host}) returned HTTP ${safeStatus} for this ${action} URL. The signed link may have expired — refresh the title and try again.`;
    } else {
      message = `MovieBox's video CDN (${host}) returned HTTP ${safeStatus} while trying to ${action} this video.`;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Proxy-Error', `upstream_${safeStatus}`);
    res.status(safeStatus).json({
      error: message,
      upstreamStatus: safeStatus,
      host,
    });
  }

  // 3 MiB on Vercel serverless (under 4.5 MB payload cap), 24 MiB on Cloud Run / AI Studio (fits large moov headers)
  const MAX_VIDEO_CHUNK_BYTES = process.env.VERCEL ? 3 * 1024 * 1024 : 24 * 1024 * 1024;

  function buildCappedRangeHeader(rawRange: string | undefined): string {
    if (!rawRange) {
      return `bytes=0-${MAX_VIDEO_CHUNK_BYTES - 1}`;
    }
    const trimmed = rawRange.trim();
    const match = trimmed.match(/^bytes=(\d*)-(\d*)$/);
    if (!match) {
      return `bytes=0-${MAX_VIDEO_CHUNK_BYTES - 1}`;
    }
    const startStr = match[1];
    const endStr = match[2];
    if (!startStr && endStr) {
      // Suffix range like bytes=-500 (keep bounded)
      const suffix = Math.min(MAX_VIDEO_CHUNK_BYTES, Math.max(1, Number(endStr) || 1));
      return `bytes=-${suffix}`;
    }
    const start = Math.max(0, Number(startStr || 0));
    if (!endStr) {
      return `bytes=${start}-${start + MAX_VIDEO_CHUNK_BYTES - 1}`;
    }
    const requestedEnd = Number(endStr);
    if (!Number.isFinite(requestedEnd) || requestedEnd < start) {
      return `bytes=${start}-${start + MAX_VIDEO_CHUNK_BYTES - 1}`;
    }
    const cappedEnd = Math.min(requestedEnd, start + MAX_VIDEO_CHUNK_BYTES - 1);
    return `bytes=${start}-${cappedEnd}`;
  }

  app.get('/api/moviebox/video', async (req, res) => {
    const rawUrl = String(req.query.url || '').trim();
    const parsed = isAllowedSubtitleHost(rawUrl);
    if (!parsed) {
      res.status(400).json({ error: 'Disallowed video host or URL.' });
      return;
    }

    const controller = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.on('close', onClose);

    const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : undefined;
    const upstreamRange = buildCappedRangeHeader(rangeHeader);

    try {
      let upstream: Response | null = null;

      for (const referer of VIDEO_REFERERS) {
        let currentUrl = parsed.toString();
        let attempt: Response | null = null;

        for (let hop = 0; hop < 4; hop += 1) {
          const headers: Record<string, string> = {
            'User-Agent': VIDEO_UA,
            Referer: referer,
            Accept: '*/*',
            Range: upstreamRange,
          };

          const resp = await fetch(currentUrl, {
            method: 'GET',
            headers,
            redirect: 'manual',
            signal: controller.signal,
          });

          if (resp.status >= 300 && resp.status < 400) {
            const loc = resp.headers.get('location');
            if (!loc) {
              attempt = null;
              break;
            }
            const nextParsed = isAllowedSubtitleHost(new URL(loc, currentUrl).toString());
            if (!nextParsed) {
              res.off('close', onClose);
              res.status(400).json({ error: 'Disallowed video redirect target.' });
              return;
            }
            currentUrl = nextParsed.toString();
            continue;
          }

          attempt = resp;
          break;
        }

        if (!attempt) continue;
        if (attempt.ok || attempt.status === 206) {
          upstream = attempt;
          break;
        }
        // Drain rejected body before trying next Referer
        attempt.body?.cancel().catch(() => {});
        if (attempt.status !== 403 && attempt.status !== 429) {
          upstream = attempt;
          break;
        }
      }

      if (!upstream || (!upstream.ok && upstream.status !== 206)) {
        res.off('close', onClose);
        const status = upstream ? upstream.status : 502;
        if (upstream) upstream.body?.cancel().catch(() => {});
        sendUpstreamVideoError(res, status, parsed.hostname, 'stream');
        return;
      }

      const contentType = upstream.headers.get('content-type') || 'video/mp4';
      if (contentType.toLowerCase().includes('text/html')) {
        upstream.body?.cancel().catch(() => {});
        res.off('close', onClose);
        res.status(502).json({ error: 'Upstream CDN rejected video stream request.' });
        return;
      }

      res.status(upstream.status);
      res.setHeader('Content-Type', contentType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-transform');
      res.setHeader('Accept-Ranges', 'bytes');
      const contentRange = upstream.headers.get('content-range');
      if (contentRange) res.setHeader('Content-Range', contentRange);
      const contentLength = upstream.headers.get('content-length');
      if (contentLength) res.setHeader('Content-Length', contentLength);
      const etag = upstream.headers.get('etag');
      if (etag) res.setHeader('ETag', etag);

      if (req.method === 'HEAD' || !upstream.body) {
        upstream.body?.cancel().catch(() => {});
        res.off('close', onClose);
        res.end();
        return;
      }

      const nodeStream = Readable.fromWeb(upstream.body as unknown as NodeWebReadableStream);
      nodeStream.on('error', () => {
        res.off('close', onClose);
        if (!res.headersSent) res.status(502).end();
        else res.destroy();
      });
      nodeStream.on('end', () => {
        res.off('close', onClose);
      });
      nodeStream.pipe(res);
    } catch {
      res.off('close', onClose);
      if (!controller.signal.aborted && !res.headersSent) {
        res.status(502).end();
      }
    }
  });

  // Strict SSRF-allowlisted MP4 download proxy with sanitized attachment filename
  app.get('/api/moviebox/download', async (req, res) => {
    const rawUrl = String(req.query.url || '').trim();
    const parsed = isAllowedSubtitleHost(rawUrl);
    if (!parsed) {
      res.status(400).json({ error: 'Disallowed download host or URL.' });
      return;
    }

    const rawName = String(req.query.filename || 'moviebox-video.mp4');
    const safeStem = rawName
      .replace(/\.mp4$/i, '')
      .replace(/[^a-zA-Z0-9._\- ]+/g, '')
      .trim()
      .slice(0, 90);
    const safeFilename = `${safeStem || 'moviebox-video'}.mp4`;

    const controller = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.on('close', onClose);

    try {
      let upstream: Response | null = null;
      for (const referer of VIDEO_REFERERS) {
        let currentUrl = parsed.toString();
        let attempt: Response | null = null;
        for (let hop = 0; hop < 4; hop += 1) {
          const resp = await fetch(currentUrl, {
            method: 'GET',
            headers: {
              'User-Agent': VIDEO_UA,
              Referer: referer,
              Accept: '*/*',
            },
            redirect: 'manual',
            signal: controller.signal,
          });
          if (resp.status >= 300 && resp.status < 400) {
            const loc = resp.headers.get('location');
            if (!loc) {
              attempt = null;
              break;
            }
            const nextParsed = isAllowedSubtitleHost(new URL(loc, currentUrl).toString());
            if (!nextParsed) {
              res.off('close', onClose);
              res.status(400).json({ error: 'Disallowed download redirect target.' });
              return;
            }
            currentUrl = nextParsed.toString();
            continue;
          }
          attempt = resp;
          break;
        }
        if (!attempt) continue;
        if (attempt.ok) {
          upstream = attempt;
          break;
        }
        attempt.body?.cancel().catch(() => {});
        if (attempt.status !== 403 && attempt.status !== 429) {
          upstream = attempt;
          break;
        }
      }

      if (!upstream || !upstream.ok || !upstream.body) {
        res.off('close', onClose);
        const status = upstream ? upstream.status : 502;
        if (upstream) upstream.body?.cancel().catch(() => {});
        sendUpstreamVideoError(res, status, parsed.hostname, 'download');
        return;
      }

      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      const contentLength = upstream.headers.get('content-length');
      if (contentLength) res.setHeader('Content-Length', contentLength);

      const nodeStream = Readable.fromWeb(upstream.body as unknown as NodeWebReadableStream);
      nodeStream.on('error', () => {
        res.off('close', onClose);
        if (!res.headersSent) res.status(502).end();
        else res.destroy();
      });
      nodeStream.on('end', () => {
        res.off('close', onClose);
      });
      nodeStream.pipe(res);
    } catch {
      res.off('close', onClose);
      if (!controller.signal.aborted && !res.headersSent) {
        res.status(502).end();
      }
    }
  });

  // Return structured JSON for any unexpected Express errors on /api routes
  app.use('/api', (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (res.headersSent) return;
    const message = err instanceof Error ? err.message : 'Internal server error';
    res.status(500).json({ error: message });
  });

  return app;
}

async function startServer() {
  const app = createApiApp();

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

if (!process.env.VERCEL) {
  void startServer();
}

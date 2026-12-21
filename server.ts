import 'dotenv/config';
import { execFileSync, spawn } from 'child_process';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const WATERMARK_BADGE_PATH = path.resolve(__dirname, 'public/assets/moviestream_wm_badge.png');
const FFMPEG_AVAILABLE = (() => {
  if (process.env.VERCEL) return false;
  try {
    execFileSync('which', ['ffmpeg'], { stdio: 'ignore' });
    return fs.existsSync(WATERMARK_BADGE_PATH);
  } catch {
    return false;
  }
})();
const MAX_CONCURRENT_WATERMARKS = 2;
let activeWatermarkJobs = 0;

function isAllowedVideoDownloadUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false;
    if (parsed.port && parsed.port !== '443') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'api.yocinema.cc.cd' ||
      host.endsWith('.yocinema.cc.cd') ||
      host === 'stream.yocinema.dpdns.org' ||
      host === 'axis.yocinema.dpdns.org' ||
      host.endsWith('.yocinema.dpdns.org') ||
      host === 'cdn.jeliostarrdev.qzz.io' ||
      host.endsWith('.jeliostarrdev.qzz.io')
    );
  } catch {
    return false;
  }
}

function sanitizeDownloadFilename(rawTitle: string): string {
  const cleaned = rawTitle
    .replace(/[^a-zA-Z0-9 ._-]+/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 80);
  const base = cleaned || 'MovieStream_Video';
  return base.toLowerCase().endsWith('.mp4') ? base : `${base}.mp4`;
}

const PORT = Number(process.env.PORT) || 3000;
const YOCINEMA_ORIGIN = 'https://api.yocinema.cc.cd';
const YOCINEMA_BASE = `${YOCINEMA_ORIGIN}/api/v1`;
const SAFE_SUBJECT_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;
const PUBLIC_CACHE_TTL_MS = 3 * 60 * 1000;
const STREAM_TOKEN_TTL_BUFFER_MS = 60 * 1000;

type SortKey = 'RECOMMEND' | 'HOTTEST' | 'LATEST' | 'RATING';

interface RawYocinemaItem {
  _id?: string;
  id?: string;
  title?: string;
  description?: string;
  releaseDate?: string | null;
  duration?: number | null;
  genre?: string | string[] | null;
  cover?: string | null;
  stills?: string | null;
  heroImage?: string | null;
  imdbRating?: number | string | null;
  imdbRatingCount?: number | null;
  country?: string | null;
  type?: string | null;
  vjName?: string | null;
  streamUrl?: string | null;
  downloadUrl?: string | null;
  episodes?: Array<{
    _id?: string;
    season?: number;
    episode?: number;
    seasonNumber?: number;
    episodeNumber?: number;
    title?: string;
    duration?: number;
    still?: string;
    streamUrl?: string;
    downloadUrl?: string;
  }>;
  seasons?: Array<{
    seasonNumber?: number;
    episodes?: Array<{
      _id?: string;
      episodeNumber?: number;
      title?: string;
      duration?: number;
      still?: string;
    }>;
  }>;
}

interface MappedMediaItem {
  subject_id: string;
  title: string;
  type: 'Movie' | 'Series';
  subject_type: 1 | 2;
  release_date: string | null;
  year: string | null;
  imdb_rating: string | null;
  genre: string | null;
  country: string | null;
  cover: string | null;
  banner_image: string | null;
  detail_path: string | null;
  language: string | null;
  vj_name: string | null;
  duration: number | null;
}

function parsePositiveInt(raw: unknown, fallback: number, max: number): number {
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.min(n, max);
}

function getApiKey(): string {
  const raw = (process.env.YOCINEMA_API_KEY || '').trim();
  if (!raw || raw === 'YOC_your_key_here') return '';
  return raw;
}

function unwrapYocinemaData<T = Record<string, unknown>>(payload: unknown): T {
  let cur: unknown = payload;
  for (let i = 0; i < 3; i += 1) {
    if (cur && typeof cur === 'object' && 'data' in (cur as Record<string, unknown>)) {
      const next = (cur as Record<string, unknown>).data;
      if (next && typeof next === 'object') {
        cur = next;
        continue;
      }
    }
    break;
  }
  return cur as T;
}

function normalizeDurationSec(raw: number | null | undefined): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return null;
  // YOCINEMA public feed reports durations like 65 or 179 (minutes), while full detail uses seconds like 7680
  return raw <= 420 ? Math.round(raw * 60) : Math.round(raw);
}

function normalizeGenre(raw: string | string[] | null | undefined): string | null {
  if (Array.isArray(raw)) {
    const clean = raw.map((g) => String(g).trim()).filter(Boolean);
    return clean.length ? clean.join(', ') : null;
  }
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  return null;
}

function normalizeCoverUrl(raw: string | null | undefined, id: string, useProxy: boolean): string | null {
  if (useProxy) {
    return `/api/catalog/image/${encodeURIComponent(id)}/cover`;
  }
  if (!raw || typeof raw !== 'string') {
    return `${YOCINEMA_BASE}/movies/public/cover/${encodeURIComponent(id)}`;
  }
  const trimmed = raw.trim();
  if (trimmed.startsWith('/')) {
    return `${YOCINEMA_ORIGIN}${trimmed}`;
  }
  if (trimmed.startsWith('https://')) return trimmed;
  return null;
}

function mapSortForAuthenticated(raw: SortKey): 'featured' | 'latest' | 'rating' {
  if (raw === 'LATEST') return 'latest';
  if (raw === 'RATING') return 'rating';
  return 'featured';
}

function mapSortForPublic(raw: SortKey): 'popular' | 'latest' | 'rating' {
  if (raw === 'LATEST') return 'latest';
  if (raw === 'RATING') return 'rating';
  return 'popular';
}

function mapItem(raw: RawYocinemaItem, useProxy: boolean): MappedMediaItem | null {
  const id = String(raw._id || raw.id || '').trim();
  if (!id || !SAFE_SUBJECT_ID_REGEX.test(id)) return null;
  const isSeries = String(raw.type || '').toLowerCase() === 'series';
  const releaseDate = typeof raw.releaseDate === 'string' && raw.releaseDate.trim() ? raw.releaseDate.trim() : null;
  const year = releaseDate && /^\d{4}/.test(releaseDate) ? releaseDate.slice(0, 4) : null;
  const ratingNum = Number(raw.imdbRating);
  const imdbRating = Number.isFinite(ratingNum) && ratingNum > 0 ? ratingNum.toFixed(1) : null;
  const vjName = typeof raw.vjName === 'string' && raw.vjName.trim() ? raw.vjName.trim() : null;
  const cover = normalizeCoverUrl(raw.cover, id, useProxy);
  const bannerImage = useProxy ? `/api/catalog/image/${encodeURIComponent(id)}/hero` : cover;

  return {
    subject_id: id,
    title: String(raw.title || 'Untitled').trim(),
    type: isSeries ? 'Series' : 'Movie',
    subject_type: isSeries ? 2 : 1,
    release_date: releaseDate,
    year,
    imdb_rating: imdbRating,
    genre: normalizeGenre(raw.genre),
    country: typeof raw.country === 'string' && raw.country.trim() ? raw.country.trim() : null,
    cover,
    banner_image: bannerImage,
    detail_path: id,
    language: vjName ? `Luganda (${vjName})` : 'Original',
    vj_name: vjName,
    duration: normalizeDurationSec(raw.duration),
  };
}

function normalizeSort(raw: unknown): SortKey {
  const val = String(raw || 'RECOMMEND').toUpperCase();
  if (val === 'HOTTEST' || val === 'LATEST' || val === 'RATING' || val === 'RECOMMEND') {
    return val;
  }
  return 'RECOMMEND';
}

async function yocinemaFetch(
  apiPath: string,
  options: { method?: 'GET' | 'POST'; apiKey?: string; body?: unknown; timeoutMs?: number } = {}
): Promise<Response> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.apiKey) headers['X-API-Key'] = options.apiKey;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 12000);
  try {
    return await fetch(`${YOCINEMA_BASE}${apiPath}`, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function yocinemaJson<T>(
  apiPath: string,
  options: { method?: 'GET' | 'POST'; apiKey?: string; body?: unknown; timeoutMs?: number } = {}
): Promise<T> {
  const resp = await yocinemaFetch(apiPath, options);
  const text = await resp.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  if (!resp.ok) {
    const errMsg =
      parsed && typeof parsed === 'object' && 'error' in (parsed as Record<string, unknown>)
        ? String((parsed as Record<string, unknown>).error)
        : `YOCINEMA API returned HTTP ${resp.status}`;
    const err = new Error(errMsg) as Error & { status?: number };
    err.status = resp.status;
    throw err;
  }
  return unwrapYocinemaData<T>(parsed);
}

// In-memory caches to respect rate limits and eliminate repeated round-trips
const publicFeedCache = new Map<string, { expiresAt: number; items: MappedMediaItem[] }>();
const streamTokenCache = new Map<string, { token: string; expiresAt: number }>();
const directStreamUrlCache = new Map<string, { url: string; expiresAt: number }>();

const IMAGE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const IMAGE_CACHE_MAX_ITEMS = 240;
const IMAGE_CACHE_MAX_TOTAL_BYTES = 60 * 1024 * 1024;
const IMAGE_CACHE_MAX_SINGLE_BYTES = 2 * 1024 * 1024;
const DIRECT_STREAM_CACHE_TTL_MS = 10 * 60 * 1000;

interface CachedImageEntry {
  contentType: string;
  buffer: Buffer;
  expiresAt: number;
}

const imageCache = new Map<string, CachedImageEntry>();
let imageCacheBytes = 0;

function getCachedImage(key: string): CachedImageEntry | null {
  const entry = imageCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    imageCacheBytes -= entry.buffer.byteLength;
    imageCache.delete(key);
    return null;
  }
  // Refresh LRU order
  imageCache.delete(key);
  imageCache.set(key, entry);
  return entry;
}

function setCachedImage(key: string, contentType: string, buffer: Buffer) {
  if (buffer.byteLength === 0 || buffer.byteLength > IMAGE_CACHE_MAX_SINGLE_BYTES) return;
  const existing = imageCache.get(key);
  if (existing) {
    imageCacheBytes -= existing.buffer.byteLength;
    imageCache.delete(key);
  }
  while (
    imageCache.size >= IMAGE_CACHE_MAX_ITEMS ||
    imageCacheBytes + buffer.byteLength > IMAGE_CACHE_MAX_TOTAL_BYTES
  ) {
    const oldestKey = imageCache.keys().next().value;
    if (!oldestKey) break;
    const oldest = imageCache.get(oldestKey);
    if (oldest) imageCacheBytes -= oldest.buffer.byteLength;
    imageCache.delete(oldestKey);
  }
  imageCache.set(key, {
    contentType,
    buffer,
    expiresAt: Date.now() + IMAGE_CACHE_TTL_MS,
  });
  imageCacheBytes += buffer.byteLength;
}

async function resolveDirectRedirectUrl(playUrl: string): Promise<string> {
  const cached = directStreamUrlCache.get(playUrl);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.url;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const resp = await fetch(playUrl, {
      method: 'GET',
      redirect: 'manual',
      headers: { Range: 'bytes=0-0' },
      signal: controller.signal,
    });
    const isRedirect = resp.status >= 300 && resp.status < 400;
    const location = isRedirect ? resp.headers.get('location') : null;
    // Release body immediately if non-redirect
    if (resp.body) {
      void resp.body.cancel().catch(() => {});
    }
    if (location && location.startsWith('https://')) {
      if (directStreamUrlCache.size > 300) {
        const oldestKey = directStreamUrlCache.keys().next().value;
        if (oldestKey) directStreamUrlCache.delete(oldestKey);
      }
      directStreamUrlCache.set(playUrl, {
        url: location,
        expiresAt: Date.now() + DIRECT_STREAM_CACHE_TTL_MS,
      });
      return location;
    }
    directStreamUrlCache.set(playUrl, {
      url: playUrl,
      expiresAt: Date.now() + 2 * 60 * 1000,
    });
    return playUrl;
  } catch {
    directStreamUrlCache.set(playUrl, {
      url: playUrl,
      expiresAt: Date.now() + 30 * 1000,
    });
    return playUrl;
  } finally {
    clearTimeout(timer);
  }
}

async function streamAndCacheImage(
  cacheKey: string,
  upstream: Response,
  res: express.Response
): Promise<void> {
  const contentType = upstream.headers.get('content-type') || 'image/jpeg';
  const contentLength = upstream.headers.get('content-length');
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
  res.setHeader('X-Cache', 'MISS');
  if (contentLength) {
    res.setHeader('Content-Length', contentLength);
  }

  if (!upstream.body) {
    const buf = Buffer.from(await upstream.arrayBuffer());
    setCachedImage(cacheKey, contentType, buf);
    res.send(buf);
    return;
  }

  const reader = upstream.body.getReader();
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  let cacheable = true;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      res.write(chunk);
      if (cacheable) {
        totalBytes += chunk.byteLength;
        if (totalBytes <= IMAGE_CACHE_MAX_SINGLE_BYTES) {
          chunks.push(chunk);
        } else {
          cacheable = false;
          chunks.length = 0;
        }
      }
    }
    res.end();
    if (cacheable && totalBytes > 0) {
      setCachedImage(cacheKey, contentType, Buffer.concat(chunks, totalBytes));
    }
  } catch {
    if (!res.headersSent) {
      res.status(502).end();
    } else {
      res.end();
    }
  }
}

async function getPublicFeed(sort: 'latest' | 'popular' | 'rating'): Promise<MappedMediaItem[]> {
  const cached = publicFeedCache.get(sort);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.items;
  }
  const data = await yocinemaJson<{ movies?: RawYocinemaItem[] }>(
    `/movies/public?limit=50&sort=${encodeURIComponent(sort)}`
  );
  const rawList = Array.isArray(data?.movies) ? data.movies : [];
  const items = rawList
    .map((item) => mapItem(item, false))
    .filter((item): item is MappedMediaItem => item !== null);
  publicFeedCache.set(sort, { expiresAt: Date.now() + PUBLIC_CACHE_TTL_MS, items });
  return items;
}

async function getAllPublicUnique(): Promise<MappedMediaItem[]> {
  const [latest, popular, rating] = await Promise.all([
    getPublicFeed('latest').catch(() => []),
    getPublicFeed('popular').catch(() => []),
    getPublicFeed('rating').catch(() => []),
  ]);
  const seen = new Set<string>();
  const merged: MappedMediaItem[] = [];
  for (const item of [...popular, ...latest, ...rating]) {
    if (!seen.has(item.subject_id)) {
      seen.add(item.subject_id);
      merged.push(item);
    }
  }
  return merged;
}

function filterAndPaginateLocal(
  source: MappedMediaItem[],
  query: {
    type?: 'movie' | 'series';
    genre?: string;
    vj?: string;
    year?: string;
    search?: string;
    page: number;
    perPage: number;
  }
): { page: number; per_page: number; total: number; items: MappedMediaItem[] } {
  const genreLower = query.genre && query.genre !== 'ALL' ? query.genre.toLowerCase() : '';
  const vjLower = query.vj && query.vj !== 'ALL' ? query.vj.toLowerCase() : '';
  const yearFilter = query.year && query.year !== 'ALL' ? query.year : '';
  const searchLower = query.search ? query.search.toLowerCase() : '';

  const filtered = source.filter((item) => {
    if (query.type === 'series' && item.subject_type !== 2) return false;
    if (query.type === 'movie' && item.subject_type !== 1) return false;
    if (genreLower && !(item.genre || '').toLowerCase().includes(genreLower)) return false;
    if (vjLower && !(item.vj_name || '').toLowerCase().includes(vjLower)) return false;
    if (yearFilter) {
      if (yearFilter === '2010s') {
        const y = Number(item.year);
        if (!y || y < 2010 || y > 2019) return false;
      } else if (yearFilter === '2000s') {
        const y = Number(item.year);
        if (!y || y < 2000 || y > 2009) return false;
      } else if (item.year !== yearFilter) {
        return false;
      }
    }
    if (searchLower && !item.title.toLowerCase().includes(searchLower)) return false;
    return true;
  });

  const start = (query.page - 1) * query.perPage;
  return {
    page: query.page,
    per_page: query.perPage,
    total: filtered.length,
    items: filtered.slice(start, start + query.perPage),
  };
}

async function mintStreamToken(subjectId: string, apiKey: string): Promise<{ token: string; expiresIn: number }> {
  const cached = streamTokenCache.get(subjectId);
  if (cached && cached.expiresAt - STREAM_TOKEN_TTL_BUFFER_MS > Date.now()) {
    return {
      token: cached.token,
      expiresIn: Math.max(60, Math.floor((cached.expiresAt - Date.now()) / 1000)),
    };
  }
  const resp = await yocinemaJson<{ streamToken?: string; token?: string; expiresIn?: number }>(
    `/movies/${encodeURIComponent(subjectId)}/stream-token`,
    { method: 'POST', apiKey, body: {} }
  );
  const token = String(resp?.streamToken || resp?.token || '').trim();
  if (!token) throw new Error('Failed to mint stream token.');
  const expiresIn = Math.max(300, Number(resp?.expiresIn) || 3600);
  streamTokenCache.set(subjectId, { token, expiresAt: Date.now() + expiresIn * 1000 });
  return { token, expiresIn };
}

function normalizeErrorStatus(err: unknown): { status: number; message: string } {
  const status =
    err && typeof err === 'object' && 'status' in err && typeof (err as { status?: unknown }).status === 'number'
      ? (err as { status: number }).status
      : 502;
  const message = err instanceof Error ? err.message : 'Upstream catalog error';
  return { status: status >= 400 && status <= 599 ? status : 502, message };
}

export function createApiApp(): express.Express {
  const app = express();
  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/catalog/status', (_req, res) => {
    const hasApiKey = Boolean(getApiKey());
    res.json({
      ok: true,
      connected: true,
      provider: 'yocinema',
      mode: hasApiKey ? 'authenticated' : 'public',
      hasApiKey,
      watermarkDownloadAvailable: FFMPEG_AVAILABLE,
    });
  });

  app.get('/api/catalog/facets', async (_req, res) => {
    const apiKey = getApiKey();
    try {
      if (apiKey) {
        const data = await yocinemaJson<{ genres?: string[]; vjs?: string[]; types?: string[] }>(
          '/movies/facets',
          { apiKey }
        );
        res.json({
          genres: Array.isArray(data?.genres) ? data.genres : [],
          vjs: Array.isArray(data?.vjs) ? data.vjs : [],
          types: Array.isArray(data?.types) ? data.types : ['movie', 'series'],
        });
        return;
      }
      const all = await getAllPublicUnique();
      const genres = new Set<string>();
      const vjs = new Set<string>();
      for (const item of all) {
        if (item.genre) {
          for (const g of item.genre.split(',')) {
            const trimmed = g.trim();
            if (trimmed) genres.add(trimmed);
          }
        }
        if (item.vj_name) vjs.add(item.vj_name);
      }
      res.json({
        genres: Array.from(genres).sort(),
        vjs: Array.from(vjs).sort(),
        types: ['movie', 'series'],
      });
    } catch (err) {
      const { status, message } = normalizeErrorStatus(err);
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/catalog/home', async (_req, res) => {
    const apiKey = getApiKey();
    try {
      if (apiKey) {
        const [featuredRes, latestRes] = await Promise.all([
          yocinemaJson<{ movies?: RawYocinemaItem[] }>('/movies?page=1&limit=16&sort=featured', { apiKey }),
          yocinemaJson<{ movies?: RawYocinemaItem[] }>('/movies?page=1&limit=16&sort=latest', { apiKey }),
        ]);
        const banners = (featuredRes?.movies || [])
          .map((m) => mapItem(m, true))
          .filter((m): m is MappedMediaItem => m !== null)
          .slice(0, 8);
        const latest = (latestRes?.movies || [])
          .map((m) => mapItem(m, true))
          .filter((m): m is MappedMediaItem => m !== null);
        res.json({
          banners,
          sections: latest.length ? [{ title: 'Latest Additions', items: latest }] : [],
          mode: 'authenticated',
          hasApiKey: true,
        });
        return;
      }

      const [popular, latest] = await Promise.all([
        getPublicFeed('popular'),
        getPublicFeed('latest'),
      ]);
      res.json({
        banners: popular.slice(0, 8),
        sections: latest.length ? [{ title: 'Latest Additions', items: latest.slice(0, 12) }] : [],
        mode: 'public',
        hasApiKey: false,
      });
    } catch (err) {
      const { status, message } = normalizeErrorStatus(err);
      res.status(status).json({ error: message });
    }
  });

  const handleCatalogList = (fixedType: 'movie' | 'series') => async (req: express.Request, res: express.Response) => {
    const page = Math.max(1, parsePositiveInt(req.query.page, 1, 200));
    const perPage = Math.max(1, parsePositiveInt(req.query.per_page, 24, 50));
    const sort = normalizeSort(req.query.sort);
    const genre = typeof req.query.genre === 'string' ? req.query.genre.trim() : '';
    const vj = typeof req.query.vj === 'string' ? req.query.vj.trim() : '';
    const year = typeof req.query.year === 'string' ? req.query.year.trim() : '';
    const apiKey = getApiKey();

    try {
      if (apiKey) {
        const params = new URLSearchParams({
          page: String(page),
          limit: String(perPage),
          type: fixedType,
          sort: mapSortForAuthenticated(sort),
        });
        if (genre && genre !== 'ALL') params.set('genre', genre);
        if (vj && vj !== 'ALL') params.set('vj', vj);
        const data = await yocinemaJson<{
          movies?: RawYocinemaItem[];
          pagination?: { page?: number; limit?: number; total?: number };
        }>(`/movies?${params.toString()}`, { apiKey });
        let items = (data?.movies || [])
          .map((m) => mapItem(m, true))
          .filter((m): m is MappedMediaItem => m !== null);
        if (year && year !== 'ALL') {
          items = filterAndPaginateLocal(items, { year, page: 1, perPage: items.length || 1 }).items;
        }
        res.json({
          page: data?.pagination?.page ?? page,
          per_page: data?.pagination?.limit ?? perPage,
          total: data?.pagination?.total ?? items.length,
          items,
        });
        return;
      }

      const publicFeed = await getPublicFeed(mapSortForPublic(sort));
      const allFallback = publicFeed.length > 0 ? publicFeed : await getAllPublicUnique();
      const result = filterAndPaginateLocal(allFallback, {
        type: fixedType,
        genre,
        vj,
        year,
        page,
        perPage,
      });
      // If a single sort bucket had very few matching series/movies, broaden to merged public feed
      if (result.total < Math.min(perPage, 12) && !genre && !vj && !year && page === 1) {
        const merged = await getAllPublicUnique();
        res.json(
          filterAndPaginateLocal(merged, {
            type: fixedType,
            genre,
            vj,
            year,
            page,
            perPage,
          })
        );
        return;
      }
      res.json(result);
    } catch (err) {
      const { status, message } = normalizeErrorStatus(err);
      res.status(status).json({ error: message });
    }
  };

  app.get('/api/catalog/movies', handleCatalogList('movie'));
  app.get('/api/catalog/tv-series', handleCatalogList('series'));

  app.get('/api/catalog/search', async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (!q) {
      res.status(400).json({ error: 'Query parameter q is required.' });
      return;
    }
    const page = Math.max(1, parsePositiveInt(req.query.page, 1, 100));
    const perPage = Math.max(1, parsePositiveInt(req.query.per_page, 24, 50));
    const typeFilter = req.query.type === 'movie' || req.query.type === 'series' ? req.query.type : undefined;
    const apiKey = getApiKey();

    try {
      if (apiKey) {
        const params = new URLSearchParams({
          search: q,
          page: String(page),
          limit: String(perPage),
        });
        if (typeFilter) params.set('type', typeFilter);
        const data = await yocinemaJson<{
          movies?: RawYocinemaItem[];
          pagination?: { total?: number };
        }>(`/movies?${params.toString()}`, { apiKey });
        const results = (data?.movies || [])
          .map((m) => mapItem(m, true))
          .filter((m): m is MappedMediaItem => m !== null);
        res.json({
          query: q,
          page,
          count: data?.pagination?.total ?? results.length,
          results,
        });
        return;
      }

      const all = await getAllPublicUnique();
      const filtered = filterAndPaginateLocal(all, {
        search: q,
        type: typeFilter,
        page,
        perPage,
      });
      res.json({
        query: q,
        page,
        count: filtered.total,
        results: filtered.items,
      });
    } catch (err) {
      const { status, message } = normalizeErrorStatus(err);
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/catalog/search/suggest', async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (q.length < 2) {
      res.json({ suggestions: [] });
      return;
    }
    const apiKey = getApiKey();
    try {
      if (apiKey) {
        const params = new URLSearchParams({ search: q, page: '1', limit: '8' });
        const data = await yocinemaJson<{ movies?: RawYocinemaItem[] }>(
          `/movies?${params.toString()}`,
          { apiKey }
        );
        const suggestions = (data?.movies || [])
          .map((m) => mapItem(m, true))
          .filter((m): m is MappedMediaItem => m !== null)
          .map((m) => ({
            title: m.title,
            slug: m.subject_id,
            subject_id: m.subject_id,
            type: m.type,
          }));
        res.json({ suggestions });
        return;
      }

      const all = await getAllPublicUnique();
      const lower = q.toLowerCase();
      const suggestions = all
        .filter((m) => m.title.toLowerCase().includes(lower))
        .slice(0, 8)
        .map((m) => ({
          title: m.title,
          slug: m.subject_id,
          subject_id: m.subject_id,
          type: m.type,
        }));
      res.json({ suggestions });
    } catch {
      res.json({ suggestions: [] });
    }
  });

  // Server-side image proxy with streaming pass-through & in-memory LRU cache
  // so YOCINEMA_API_KEY never leaves the server and repeat loads are instant
  app.get('/api/catalog/image/:subjectId/:kind', async (req, res) => {
    const subjectId = req.params.subjectId.trim();
    const kind = req.params.kind.trim();
    if (!SAFE_SUBJECT_ID_REGEX.test(subjectId) || !['cover', 'hero', 'stills'].includes(kind)) {
      res.status(400).json({ error: 'Invalid image request.' });
      return;
    }
    const cacheKey = `img:${subjectId}:${kind}`;
    const hit = getCachedImage(cacheKey);
    if (hit) {
      res.setHeader('Content-Type', hit.contentType);
      res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
      res.setHeader('Content-Length', String(hit.buffer.byteLength));
      res.setHeader('X-Cache', 'HIT');
      res.send(hit.buffer);
      return;
    }
    const apiKey = getApiKey();
    if (!apiKey) {
      if (kind === 'cover' || kind === 'hero') {
        res.redirect(302, `${YOCINEMA_BASE}/movies/public/cover/${encodeURIComponent(subjectId)}`);
        return;
      }
      res.status(404).json({ error: 'API key required for stills.' });
      return;
    }
    try {
      const upstream = await yocinemaFetch(`/movies/${encodeURIComponent(subjectId)}/${kind}`, {
        apiKey,
        timeoutMs: 12000,
      });
      if (!upstream.ok) {
        if (kind === 'cover' || kind === 'hero') {
          res.redirect(302, `${YOCINEMA_BASE}/movies/public/cover/${encodeURIComponent(subjectId)}`);
          return;
        }
        res.status(upstream.status).end();
        return;
      }
      await streamAndCacheImage(cacheKey, upstream, res);
    } catch {
      if (!res.headersSent) res.status(502).end();
      else res.end();
    }
  });

  app.get('/api/catalog/episode-still/:subjectId/:season/:episode', async (req, res) => {
    const subjectId = req.params.subjectId.trim();
    const se = parsePositiveInt(req.params.season, 0, 100);
    const ep = parsePositiveInt(req.params.episode, 0, 2000);
    if (!SAFE_SUBJECT_ID_REGEX.test(subjectId) || se < 1 || ep < 1) {
      res.status(400).end();
      return;
    }
    const cacheKey = `still:${subjectId}:${se}:${ep}`;
    const hit = getCachedImage(cacheKey);
    if (hit) {
      res.setHeader('Content-Type', hit.contentType);
      res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
      res.setHeader('Content-Length', String(hit.buffer.byteLength));
      res.setHeader('X-Cache', 'HIT');
      res.send(hit.buffer);
      return;
    }
    const apiKey = getApiKey();
    if (!apiKey) {
      res.status(404).end();
      return;
    }
    try {
      const upstream = await yocinemaFetch(
        `/movies/${encodeURIComponent(subjectId)}/episodes/${se}/${ep}/still`,
        { apiKey, timeoutMs: 12000 }
      );
      if (!upstream.ok) {
        res.status(upstream.status).end();
        return;
      }
      await streamAndCacheImage(cacheKey, upstream, res);
    } catch {
      if (!res.headersSent) res.status(502).end();
      else res.end();
    }
  });

  app.get('/api/catalog/detail/:subjectId', async (req, res) => {
    const subjectId = req.params.subjectId.trim();
    if (!SAFE_SUBJECT_ID_REGEX.test(subjectId)) {
      res.status(400).json({ error: 'Invalid subject_id.' });
      return;
    }
    const apiKey = getApiKey();
    try {
      if (apiKey) {
        const raw = await yocinemaJson<RawYocinemaItem>(
          `/movies/${encodeURIComponent(subjectId)}`,
          { apiKey }
        );
        const mapped = mapItem(raw, true);
        if (!mapped) {
          res.status(404).json({ error: 'Title not found.' });
          return;
        }
        res.json({
          subject_id: mapped.subject_id,
          title: mapped.title,
          subject_type: mapped.subject_type,
          type: mapped.type,
          description: typeof raw.description === 'string' && raw.description.trim() ? raw.description.trim() : null,
          release_date: mapped.release_date,
          duration: mapped.duration,
          imdb_rating: mapped.imdb_rating,
          genre: mapped.genre,
          country: mapped.country,
          language: mapped.language,
          vj_name: mapped.vj_name,
          cover: mapped.cover,
          banner_image: mapped.banner_image,
          detail_path: mapped.subject_id,
          dubs: [],
        });
        return;
      }

      const all = await getAllPublicUnique();
      const found = all.find((x) => x.subject_id === subjectId);
      if (!found) {
        res.status(404).json({
          error: 'Add YOCINEMA_API_KEY in server secrets to load full details for this title.',
        });
        return;
      }
      res.json({
        subject_id: found.subject_id,
        title: found.title,
        subject_type: found.subject_type,
        type: found.type,
        description: null,
        release_date: found.release_date,
        duration: found.duration,
        imdb_rating: found.imdb_rating,
        genre: found.genre,
        country: found.country,
        language: found.language,
        vj_name: found.vj_name,
        cover: found.cover,
        banner_image: found.banner_image,
        detail_path: found.subject_id,
        dubs: [],
      });
    } catch (err) {
      const { status, message } = normalizeErrorStatus(err);
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/catalog/episodes/:subjectId', async (req, res) => {
    const subjectId = req.params.subjectId.trim();
    if (!SAFE_SUBJECT_ID_REGEX.test(subjectId)) {
      res.status(400).json({ error: 'Invalid subject_id.' });
      return;
    }
    const apiKey = getApiKey();
    if (!apiKey) {
      res.json({ subject_id: subjectId, seasons: [] });
      return;
    }
    try {
      const data = await yocinemaJson<{
        episodes?: Array<{
          season?: number;
          episode?: number;
          title?: string;
          duration?: number;
          still?: string;
        }>;
      }>(`/movies/${encodeURIComponent(subjectId)}/episodes`, { apiKey });

      const seasonMap = new Map<
        number,
        Array<{ episode: number; title: string; duration: number | null; still: string | null }>
      >();
      for (const ep of data?.episodes || []) {
        const sNum = Number(ep.season) || 1;
        const eNum = Number(ep.episode) || 0;
        if (sNum < 1 || eNum < 1) continue;
        const list = seasonMap.get(sNum) || [];
        list.push({
          episode: eNum,
          title: typeof ep.title === 'string' ? ep.title.trim() : '',
          duration: normalizeDurationSec(ep.duration),
          still: ep.still
            ? `/api/catalog/episode-still/${encodeURIComponent(subjectId)}/${sNum}/${eNum}`
            : null,
        });
        seasonMap.set(sNum, list);
      }

      const seasons = Array.from(seasonMap.entries())
        .sort(([a], [b]) => a - b)
        .map(([seasonNum, eps]) => {
          eps.sort((a, b) => a.episode - b.episode);
          const maxEp = eps.reduce((acc, item) => Math.max(acc, item.episode), eps.length);
          return {
            season: seasonNum,
            episode_count: Math.max(eps.length, maxEp),
            resolutions: [],
            episodes: eps,
          };
        });

      res.json({ subject_id: subjectId, seasons });
    } catch (err) {
      const status =
        err && typeof err === 'object' && 'status' in err ? (err as { status?: number }).status : 0;
      if (status === 400) {
        // Movie (not a series)
        res.json({ subject_id: subjectId, seasons: [] });
        return;
      }
      res.json({ subject_id: subjectId, seasons: [] });
    }
  });

  app.get('/api/catalog/stream/:subjectId', async (req, res) => {
    const subjectId = req.params.subjectId.trim();
    if (!SAFE_SUBJECT_ID_REGEX.test(subjectId)) {
      res.status(400).json({ error: 'Invalid subject_id.' });
      return;
    }
    const se = parsePositiveInt(req.query.se, 0, 100);
    const ep = parsePositiveInt(req.query.ep, 0, 2000);
    const apiKey = getApiKey();

    if (!apiKey) {
      res.json({
        subject_id: subjectId,
        season: se,
        episode: ep,
        count: 0,
        streams: [],
        requiresApiKey: true,
        message: 'Add YOCINEMA_API_KEY in server secrets to unlock full playback and episodes.',
      });
      return;
    }

    try {
      const { token } = await mintStreamToken(subjectId, apiKey);
      const isEpisode = se >= 1 && ep >= 1;
      const basePath = isEpisode
        ? `${YOCINEMA_BASE}/movies/${encodeURIComponent(subjectId)}/episodes/${se}/${ep}`
        : `${YOCINEMA_BASE}/movies/${encodeURIComponent(subjectId)}`;

      const translatedPlayUrl = `${basePath}/play?type=translated&streamToken=${encodeURIComponent(token)}`;
      const originalPlayUrl = `${basePath}/play?type=original&streamToken=${encodeURIComponent(token)}`;

      // Resolve the upstream 307 redirect server-side in parallel so the browser video element
      // connects straight to the CDN instead of waiting an extra ~2s redirect hop.
      const [directTranslatedUrl, directOriginalUrl] = await Promise.all([
        resolveDirectRedirectUrl(translatedPlayUrl),
        resolveDirectRedirectUrl(originalPlayUrl),
      ]);

      const streams = [
        {
          source: 'translated',
          format: 'MP4',
          quality: 'Luganda Translated',
          quality_value: 1080,
          resolution_tag: 'Luganda',
          url: directTranslatedUrl,
          download_url: `${basePath}/download.mp4?type=translated&streamToken=${encodeURIComponent(token)}`,
          size_mb: 0,
          codec: 'H.264 / MP4',
          duration_sec: null,
          is_stub: false,
        },
        {
          source: 'original',
          format: 'MP4',
          quality: 'Original Audio',
          quality_value: 720,
          resolution_tag: 'Original',
          url: directOriginalUrl,
          download_url: `${basePath}/download.mp4?type=original&streamToken=${encodeURIComponent(token)}`,
          size_mb: 0,
          codec: 'H.264 / MP4',
          duration_sec: null,
          is_stub: false,
        },
      ];

      res.json({
        subject_id: subjectId,
        season: se,
        episode: ep,
        count: streams.length,
        streams,
        requiresApiKey: false,
      });
    } catch (err) {
      const { status, message } = normalizeErrorStatus(err);
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/catalog/stream/:subjectId/captions', (req, res) => {
    const subjectId = req.params.subjectId.trim();
    if (!SAFE_SUBJECT_ID_REGEX.test(subjectId)) {
      res.status(400).json({ error: 'Invalid subject_id.' });
      return;
    }
    const se = parsePositiveInt(req.query.se, 0, 100);
    const ep = parsePositiveInt(req.query.ep, 0, 2000);
    res.json({
      subject_id: subjectId,
      season: se,
      episode: ep,
      count: 0,
      captions: [],
    });
  });

  // ---------------------------------------------------------------------------
  // Non-Translated Catalog API (https://axis.yocinema.dpdns.org)
  // Uses the same server-side YOCINEMA_API_KEY via X-API-Key header.
  // ---------------------------------------------------------------------------
  const AXIS_BASE = 'https://axis.yocinema.dpdns.org';
  const SAFE_DETAIL_PATH_REGEX = /^[a-zA-Z0-9._-]{1,180}$/;
  const axisCache = new Map<string, { expiresAt: number; value: unknown }>();

  const AXIS_TTL = {
    LIST: 5 * 60 * 1000,
    FILTERS: 30 * 60 * 1000,
    DETAILS: 30 * 60 * 1000,
    SEASONS: 60 * 60 * 1000,
    CAPTIONS: 30 * 60 * 1000,
    STREAM: 60 * 1000,
  };

  function getAxisCached<T>(key: string): T | null {
    const entry = axisCache.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      axisCache.delete(key);
      return null;
    }
    return entry.value as T;
  }

  function setAxisCached(key: string, value: unknown, ttlMs: number) {
    if (axisCache.size > 400) {
      const oldestKey = axisCache.keys().next().value;
      if (oldestKey) axisCache.delete(oldestKey);
    }
    axisCache.set(key, { expiresAt: Date.now() + ttlMs, value });
  }

  function extractAxisErrorMessage(body: unknown, status: number): string {
    if (body && typeof body === 'object') {
      const rec = body as Record<string, unknown>;
      const dataObj = rec.data && typeof rec.data === 'object' ? (rec.data as Record<string, unknown>) : null;
      const msg = rec.error ?? rec.message ?? dataObj?.error ?? dataObj?.message;
      if (typeof msg === 'string' && msg.trim()) return msg.trim();
    }
    return `Axis API returned HTTP ${status}`;
  }

  async function axisJson<T>(apiPath: string, ttlMs = 0): Promise<T> {
    if (ttlMs > 0) {
      const hit = getAxisCached<T>(apiPath);
      if (hit !== null) return hit;
    }
    const apiKey = getApiKey();
    if (!apiKey) {
      const err = new Error('YOCINEMA_API_KEY is required in server secrets to access the Non-Translated catalog.') as Error & { status?: number };
      err.status = 401;
      throw err;
    }

    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 20000);
      try {
        const resp = await fetch(`${AXIS_BASE}${apiPath}`, {
          headers: { 'X-API-Key': apiKey, Accept: 'application/json' },
          signal: controller.signal,
        });
        const body = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          const isRetryable = resp.status === 502 || resp.status === 504 || resp.status === 500;
          const err = new Error(extractAxisErrorMessage(body, resp.status)) as Error & { status?: number };
          err.status = resp.status;
          if (isRetryable && attempt === 0) {
            lastErr = err;
            await new Promise((r) => setTimeout(r, 800));
            continue;
          }
          throw err;
        }
        if (ttlMs > 0) setAxisCached(apiPath, body, ttlMs);
        return body as T;
      } catch (err) {
        lastErr = err;
        if (attempt === 0 && !(err && typeof err === 'object' && 'status' in err && (err as { status: number }).status < 500)) {
          await new Promise((r) => setTimeout(r, 800));
          continue;
        }
        throw err;
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error('Axis API request failed.');
  }

  interface RawAxisSubject {
    title?: string;
    subjectId?: string | number;
    subjectType?: number;
    type?: string;
    detailPath?: string;
    genre?: string;
    imdbRating?: string | number;
    imdbRatingValue?: string | number;
    country?: string;
    countryName?: string;
    description?: string;
    releaseDate?: string;
    duration?: number;
    cover?: string;
    bannerImage?: string;
    hasResource?: boolean;
  }

  function isAxisNigerian(s: RawAxisSubject): boolean {
    const c = String(s.country ?? s.countryName ?? '').trim().toLowerCase();
    return c === 'nigeria';
  }

  function isAxisPlayable(s: RawAxisSubject): boolean {
    const t = String(s.type ?? '').toLowerCase();
    const okType =
      t === 'movie' ||
      t === 'tv' ||
      t === 'series' ||
      t === 'animation' ||
      s.subjectType === 1 ||
      s.subjectType === 2;
    return okType && s.hasResource !== false;
  }

  function mapAxisSubject(s: RawAxisSubject): (MappedMediaItem & { catalog: 'original' }) | null {
    const detailPath = String(s.detailPath || '').trim();
    const subjectId = String(s.subjectId || detailPath || '').trim();
    if (!detailPath || !subjectId) return null;
    const isSeries =
      s.subjectType === 2 || String(s.type || '').toLowerCase() === 'tv' || String(s.type || '').toLowerCase() === 'series';
    const releaseDate = typeof s.releaseDate === 'string' && s.releaseDate.trim() ? s.releaseDate.trim() : null;
    const year = releaseDate && /^\d{4}/.test(releaseDate) ? releaseDate.slice(0, 4) : null;
    const ratingRaw = s.imdbRatingValue ?? s.imdbRating;
    const ratingNum = Number(ratingRaw);
    const imdbRating = Number.isFinite(ratingNum) && ratingNum > 0 ? ratingNum.toFixed(1) : null;
    const country = String(s.countryName ?? s.country ?? '').trim() || null;
    const cover = typeof s.cover === 'string' && s.cover.startsWith('https://') ? s.cover : null;
    const banner = typeof s.bannerImage === 'string' && s.bannerImage.startsWith('https://') ? s.bannerImage : cover;

    return {
      subject_id: subjectId,
      title: String(s.title || 'Untitled').trim(),
      type: isSeries ? 'Series' : 'Movie',
      subject_type: isSeries ? 2 : 1,
      release_date: releaseDate,
      year,
      imdb_rating: imdbRating,
      genre: typeof s.genre === 'string' && s.genre.trim() ? s.genre.trim() : null,
      country,
      cover,
      banner_image: banner,
      detail_path: detailPath,
      language: 'Original',
      vj_name: null,
      duration: typeof s.duration === 'number' && Number.isFinite(s.duration) && s.duration > 0 ? Math.round(s.duration) : null,
      catalog: 'original',
    };
  }

  function cleanAxisList(rawItems: RawAxisSubject[], countryFilter: string | null): Array<MappedMediaItem & { catalog: 'original' }> {
    const filterLower = countryFilter && countryFilter !== 'ALL' ? countryFilter.toLowerCase() : null;
    return rawItems
      .filter((s) => {
        if (!isAxisPlayable(s)) return false;
        if (filterLower) {
          return String(s.country ?? s.countryName ?? '').trim().toLowerCase() === filterLower;
        }
        return !isAxisNigerian(s);
      })
      .map(mapAxisSubject)
      .filter((item): item is MappedMediaItem & { catalog: 'original' } => item !== null);
  }

  function isAllowedSubtitleUrl(rawUrl: string): boolean {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'https:') return false;
      return /^([a-z0-9-]+\.)*(yocinema\.dpdns\.org|jeliostarrdev\.qzz\.io)$/i.test(parsed.hostname);
    } catch {
      return false;
    }
  }

  app.get('/api/original/filters', async (_req, res) => {
    try {
      const data = await axisJson<{
        genres?: string[];
        countries?: string[];
        years?: string[];
        sortOptions?: string[];
      }>('/api/browse?filters=true', AXIS_TTL.FILTERS);
      res.json({
        genres: Array.isArray(data?.genres) ? data.genres : [],
        countries: Array.isArray(data?.countries) ? data.countries : [],
        years: Array.isArray(data?.years) ? data.years : [],
        sortOptions: Array.isArray(data?.sortOptions) ? data.sortOptions : ['Hottest', 'Latest', 'ForYou', 'Rating'],
      });
    } catch (err) {
      const { status, message } = normalizeErrorStatus(err);
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/original/trending', async (req, res) => {
    const limit = Math.max(1, parsePositiveInt(req.query.limit, 24, 50));
    try {
      const data = await axisJson<{ items?: RawAxisSubject[]; results?: RawAxisSubject[] }>(
        `/api/trending?limit=${limit}`,
        AXIS_TTL.LIST
      );
      const rawList = Array.isArray(data?.items) ? data.items : Array.isArray(data?.results) ? data.results : [];
      const items = cleanAxisList(rawList, null);
      res.json({ count: items.length, items });
    } catch (err) {
      const { status, message } = normalizeErrorStatus(err);
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/original/browse', async (req, res) => {
    const page = Math.max(1, parsePositiveInt(req.query.page, 1, 200));
    const limit = Math.max(1, parsePositiveInt(req.query.limit, 24, 50));
    const rawType = String(req.query.type || 'all').toLowerCase();
    const typeParam = rawType === 'movie' || rawType === 'tv' || rawType === 'animation' ? rawType : '';
    const genre = typeof req.query.genre === 'string' && req.query.genre !== 'ALL' ? req.query.genre.trim() : '';
    const country = typeof req.query.country === 'string' && req.query.country !== 'ALL' ? req.query.country.trim() : '';
    const year = typeof req.query.year === 'string' && req.query.year !== 'ALL' ? req.query.year.trim() : '';
    const sortRaw = String(req.query.sort || 'Hottest');
    const sort = ['Latest', 'Hottest', 'ForYou', 'Rating'].includes(sortRaw) ? sortRaw : 'Hottest';

    const params = new URLSearchParams({
      sort,
      page: String(page),
      limit: String(limit),
    });
    if (typeParam) params.set('type', typeParam);
    if (genre) params.set('genre', genre);
    if (country) params.set('country', country);
    if (year) params.set('year', year);

    try {
      const data = await axisJson<{ results?: RawAxisSubject[]; items?: RawAxisSubject[]; count?: number }>(
        `/api/browse?${params.toString()}`,
        AXIS_TTL.LIST
      );
      const rawList = Array.isArray(data?.results) ? data.results : Array.isArray(data?.items) ? data.items : [];
      const items = cleanAxisList(rawList, country || null);
      res.json({
        page,
        limit,
        hasMore: rawList.length >= limit,
        items,
      });
    } catch (err) {
      const { status, message } = normalizeErrorStatus(err);
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/original/search', async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (!q) {
      res.status(400).json({ error: 'Query parameter q is required.' });
      return;
    }
    const limit = Math.max(1, parsePositiveInt(req.query.limit, 30, 50));
    const country = typeof req.query.country === 'string' && req.query.country !== 'ALL' ? req.query.country.trim() : null;
    try {
      const data = await axisJson<{ results?: RawAxisSubject[]; items?: RawAxisSubject[]; total?: number }>(
        `/api/search?q=${encodeURIComponent(q)}&limit=${limit}`,
        AXIS_TTL.LIST
      );
      const rawList = Array.isArray(data?.results) ? data.results : Array.isArray(data?.items) ? data.items : [];
      const results = cleanAxisList(rawList, country);
      res.json({ query: q, count: results.length, total: data?.total ?? results.length, results });
    } catch (err) {
      const { status, message } = normalizeErrorStatus(err);
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/original/search/suggest', async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (q.length < 2) {
      res.json({ suggestions: [] });
      return;
    }
    try {
      const data = await axisJson<{ suggestions?: Array<{ word?: string; type?: string }> }>(
        `/api/search?q=${encodeURIComponent(q)}&mode=suggest&limit=10`,
        AXIS_TTL.LIST
      );
      const suggestions = (Array.isArray(data?.suggestions) ? data.suggestions : [])
        .filter((s) => typeof s?.word === 'string' && s.word.trim())
        .map((s) => ({
          title: String(s.word).trim(),
          slug: null,
          subject_id: '',
          type: String(s.type || '').toLowerCase() === 'tv' ? 'Series' : 'Movie',
        }));
      res.json({ suggestions });
    } catch {
      res.json({ suggestions: [] });
    }
  });

  app.get('/api/original/details/:detailPath', async (req, res) => {
    const detailPath = req.params.detailPath.trim();
    if (!SAFE_DETAIL_PATH_REGEX.test(detailPath)) {
      res.status(400).json({ error: 'Invalid detailPath.' });
      return;
    }
    try {
      const d = await axisJson<{
        detailPath?: string;
        subjectId?: string | number;
        type?: string;
        title?: string;
        description?: string;
        genre?: string;
        releaseDate?: string;
        duration?: number;
        imdbRatingValue?: string | number;
        imdbRating?: string | number;
        countryName?: string;
        country?: string;
        cover?: string;
        dubs?: Array<{ lanName?: string; lanCode?: string; type?: number; detailPath?: string }>;
      }>(`/api/details/${encodeURIComponent(detailPath)}`, AXIS_TTL.DETAILS);

      const isSeries = String(d?.type || '').toLowerCase() === 'tv' || String(d?.type || '').toLowerCase() === 'series';
      const dubs = (Array.isArray(d?.dubs) ? d.dubs : [])
        .filter((dub) => dub && dub.type === 0 && typeof dub.detailPath === 'string' && dub.detailPath.trim())
        .map((dub) => ({
          subject_id: String(dub.detailPath).trim(),
          lang_name: String(dub.lanName || dub.lanCode || 'Audio').trim(),
          language: typeof dub.lanCode === 'string' ? dub.lanCode : null,
        }));
      const ratingNum = Number(d?.imdbRatingValue ?? d?.imdbRating);

      res.json({
        subject_id: String(d?.detailPath || detailPath),
        title: String(d?.title || 'Untitled').trim(),
        subject_type: isSeries ? 2 : 1,
        type: isSeries ? 'Series' : 'Movie',
        description: typeof d?.description === 'string' && d.description.trim() ? d.description.trim() : null,
        release_date: typeof d?.releaseDate === 'string' ? d.releaseDate : null,
        duration: typeof d?.duration === 'number' && d.duration > 0 ? Math.round(d.duration) : null,
        imdb_rating: Number.isFinite(ratingNum) && ratingNum > 0 ? ratingNum.toFixed(1) : null,
        genre: typeof d?.genre === 'string' && d.genre.trim() ? d.genre.trim() : null,
        country: String(d?.countryName ?? d?.country ?? '').trim() || null,
        language: 'Original',
        vj_name: null,
        cover: typeof d?.cover === 'string' && d.cover.startsWith('https://') ? d.cover : null,
        detail_path: String(d?.detailPath || detailPath),
        dubs,
      });
    } catch (err) {
      const { status, message } = normalizeErrorStatus(err);
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/original/seasons/:detailPath', async (req, res) => {
    const detailPath = req.params.detailPath.trim();
    if (!SAFE_DETAIL_PATH_REGEX.test(detailPath)) {
      res.status(400).json({ error: 'Invalid detailPath.' });
      return;
    }
    try {
      const data = await axisJson<{
        seasons?: Array<{ season?: number; maxEp?: number; availableResolutions?: number[] }>;
      }>(`/api/seasons/${encodeURIComponent(detailPath)}`, AXIS_TTL.SEASONS);
      const seasons = (Array.isArray(data?.seasons) ? data.seasons : [])
        .filter((s) => Number(s?.season) >= 1 && Number(s?.maxEp) >= 1)
        .map((s) => ({
          season: Number(s.season),
          episode_count: Number(s.maxEp),
          resolutions: Array.isArray(s.availableResolutions) ? s.availableResolutions : [],
        }));
      res.json({ subject_id: detailPath, seasons });
    } catch {
      res.json({ subject_id: detailPath, seasons: [] });
    }
  });

  app.get('/api/original/stream/:detailPath', async (req, res) => {
    const detailPath = req.params.detailPath.trim();
    if (!SAFE_DETAIL_PATH_REGEX.test(detailPath)) {
      res.status(400).json({ error: 'Invalid detailPath.' });
      return;
    }
    const isTv = req.query.type === 'tv' || req.query.type === 'series';
    const se = Math.max(1, parsePositiveInt(req.query.season, 1, 100));
    const ep = Math.max(1, parsePositiveInt(req.query.episode, 1, 2000));
    const apiPath = isTv
      ? `/api/tv/${encodeURIComponent(detailPath)}?season=${se}&episode=${ep}`
      : `/api/movie/${encodeURIComponent(detailPath)}`;

    try {
      const data = await axisJson<{
        qualities?: Array<{
          resolution?: number;
          size_mb?: number;
          duration_sec?: number;
          codec?: string;
          vipLocked?: boolean;
          url?: string;
          downloadUrl?: string;
        }>;
        best_free?: {
          resolution?: number;
          size_mb?: number;
          duration_sec?: number;
          codec?: string;
          vipLocked?: boolean;
          url?: string;
          downloadUrl?: string;
        } | null;
      }>(apiPath, AXIS_TTL.STREAM);

      const rawQualities = Array.isArray(data?.qualities) ? data.qualities : [];
      let freeQualities = rawQualities
        .filter((q) => q && q.vipLocked !== true && typeof q.url === 'string' && q.url.startsWith('https://'))
        .sort((a, b) => (Number(b.resolution) || 0) - (Number(a.resolution) || 0));

      if (freeQualities.length === 0 && data?.best_free && data.best_free.vipLocked !== true && data.best_free.url?.startsWith('https://')) {
        freeQualities = [data.best_free];
      }

      const streams = freeQualities.map((q) => {
        const resVal = Number(q.resolution) || 0;
        const label = resVal > 0 ? `${resVal}p` : 'HD';
        return {
          source: 'axis',
          format: 'MP4',
          quality: label,
          quality_value: resVal,
          resolution_tag: label,
          url: q.url as string,
          download_url: typeof q.downloadUrl === 'string' && q.downloadUrl.startsWith('https://') ? q.downloadUrl : null,
          size_mb: Number(q.size_mb) || 0,
          codec: typeof q.codec === 'string' ? q.codec : null,
          duration_sec: typeof q.duration_sec === 'number' ? q.duration_sec : null,
          is_stub: false,
        };
      });

      res.json({
        subject_id: detailPath,
        season: isTv ? se : 0,
        episode: isTv ? ep : 0,
        count: streams.length,
        streams,
        message: streams.length === 0 ? 'No playable free source available for this title.' : undefined,
      });
    } catch (err) {
      const { status, message } = normalizeErrorStatus(err);
      res.status(status).json({ error: message });
    }
  });

  app.get('/api/original/captions/:detailPath', async (req, res) => {
    const detailPath = req.params.detailPath.trim();
    if (!SAFE_DETAIL_PATH_REGEX.test(detailPath)) {
      res.status(400).json({ error: 'Invalid detailPath.' });
      return;
    }
    const se = parsePositiveInt(req.query.season, 0, 100);
    const ep = parsePositiveInt(req.query.episode, 0, 2000);
    const qs = se >= 1 && ep >= 1 ? `?season=${se}&episode=${ep}` : '';
    try {
      const data = await axisJson<{
        captions?: Array<{ id?: string; lan?: string; lanName?: string; url?: string; size?: number }>;
      }>(`/api/captions/${encodeURIComponent(detailPath)}${qs}`, AXIS_TTL.CAPTIONS);
      const captions = (Array.isArray(data?.captions) ? data.captions : [])
        .filter((c) => typeof c?.url === 'string' && isAllowedSubtitleUrl(c.url))
        .map((c, idx) => {
          const code = String(c.lan || c.lanName || 'und').trim();
          const language = String(c.lanName || c.lan || 'Subtitle').trim();
          return {
            id: String(c.id || `${code}-${idx}`),
            language,
            code,
            url: `/api/original/caption-proxy?url=${encodeURIComponent(c.url as string)}`,
            size: typeof c.size === 'number' ? c.size : null,
          };
        });
      res.json({
        subject_id: detailPath,
        season: se,
        episode: ep,
        count: captions.length,
        captions,
      });
    } catch {
      res.json({ subject_id: detailPath, season: se, episode: ep, count: 0, captions: [] });
    }
  });

  app.get('/api/original/caption-proxy', async (req, res) => {
    const rawUrl = String(req.query.url || '').trim();
    if (!rawUrl || !isAllowedSubtitleUrl(rawUrl)) {
      res.status(400).json({ error: 'Invalid subtitle URL.' });
      return;
    }
    try {
      const upstream = await fetch(rawUrl);
      if (!upstream.ok) {
        res.status(upstream.status).end();
        return;
      }
      const srt = await upstream.text();
      const vtt = srt.trimStart().startsWith('WEBVTT')
        ? srt
        : `WEBVTT\n\n${srt.replace(/\r+/g, '').replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')}`;
      res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=1800');
      res.send(vtt);
    } catch {
      res.status(502).end();
    }
  });

  app.get('/api/catalog/download-watermarked', (req, res) => {
    if (!FFMPEG_AVAILABLE) {
      res.status(501).json({ error: 'Watermarked download is unavailable in this environment.' });
      return;
    }
    const rawUrl = String(req.query.url || '').trim();
    if (!rawUrl || !isAllowedVideoDownloadUrl(rawUrl)) {
      res.status(400).json({ error: 'Invalid video download URL.' });
      return;
    }
    if (activeWatermarkJobs >= MAX_CONCURRENT_WATERMARKS) {
      res.status(429).json({ error: 'Too many downloads processing right now. Please try again shortly.' });
      return;
    }

    const fileName = sanitizeDownloadFilename(String(req.query.title || 'MovieStream_Video'));
    activeWatermarkJobs += 1;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      activeWatermarkJobs = Math.max(0, activeWatermarkJobs - 1);
    };

    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const ffmpegArgs = [
      '-hide_banner',
      '-loglevel', 'error',
      '-reconnect', '1',
      '-reconnect_streamed', '1',
      '-reconnect_delay_max', '5',
      '-i', rawUrl,
      '-i', WATERMARK_BADGE_PATH,
      '-filter_complex', '[1:v][0:v]scale2ref=w=iw*0.14:h=ow/mdar[wm][vid];[vid][wm]overlay=W-w-20:20:format=auto[out]',
      '-map', '[out]',
      '-map', '0:a?',
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '23',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'copy',
      '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
      '-f', 'mp4',
      'pipe:1',
    ];

    const proc = spawn('ffmpeg', ffmpegArgs, { shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    let errBuf = '';

    proc.stderr.on('data', (chunk: Buffer) => {
      if (errBuf.length < 1024) {
        errBuf += chunk.toString('utf8');
      }
    });

    proc.stdout.pipe(res);

    const killProc = () => {
      if (!proc.killed) {
        try {
          proc.kill('SIGKILL');
        } catch {
          // Ignore kill errors
        }
      }
    };

    req.on('close', () => {
      if (!res.writableEnded) {
        killProc();
      }
      release();
    });

    proc.on('error', () => {
      release();
      if (!res.headersSent) {
        res.status(500).json({ error: 'Unable to start video watermarking.' });
      } else {
        res.end();
      }
    });

    proc.on('close', (code) => {
      release();
      if (code !== 0 && !res.headersSent) {
        res.status(502).json({ error: errBuf.trim() || 'Unable to process watermarked download.' });
      }
    });
  });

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

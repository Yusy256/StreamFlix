import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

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

// In-memory caches to respect rate limits
const publicFeedCache = new Map<string, { expiresAt: number; items: MappedMediaItem[] }>();
const streamTokenCache = new Map<string, { token: string; expiresAt: number }>();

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

  // Server-side image proxy so YOCINEMA_API_KEY never leaves the server
  app.get('/api/catalog/image/:subjectId/:kind', async (req, res) => {
    const subjectId = req.params.subjectId.trim();
    const kind = req.params.kind.trim();
    if (!SAFE_SUBJECT_ID_REGEX.test(subjectId) || !['cover', 'hero', 'stills'].includes(kind)) {
      res.status(400).json({ error: 'Invalid image request.' });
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
      const contentType = upstream.headers.get('content-type') || 'image/jpeg';
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      const buf = Buffer.from(await upstream.arrayBuffer());
      res.send(buf);
    } catch {
      res.status(502).end();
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
      res.setHeader('Content-Type', upstream.headers.get('content-type') || 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      const buf = Buffer.from(await upstream.arrayBuffer());
      res.send(buf);
    } catch {
      res.status(502).end();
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

      const streams = [
        {
          source: 'translated',
          format: 'MP4',
          quality: 'Luganda Translated',
          quality_value: 1080,
          resolution_tag: 'Luganda',
          url: `${basePath}/play?type=translated&streamToken=${encodeURIComponent(token)}`,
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
          url: `${basePath}/play?type=original&streamToken=${encodeURIComponent(token)}`,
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

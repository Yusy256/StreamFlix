import type {
  CatalogSort,
  MediaCaptionsResponse,
  MediaCatalogResponse,
  MediaDetail,
  MediaEpisodesResponse,
  MediaFacetsResponse,
  MediaHomeResponse,
  MediaSearchResponse,
  MediaStatusResponse,
  MediaStreamsResponse,
  MediaSuggestion,
} from '../types/media';
import { fetchWithStreamCache, makeTranslatedStreamKey } from './streamPrefetch';

async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const maxAttempts = 2;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const resp = await fetch(url, { signal });
    const text = await resp.text();
    let payload: unknown = null;
    try {
      payload = text ? JSON.parse(text) : null;
    } catch {
      payload = null;
    }
    if (!resp.ok) {
      const isTransientGateway = resp.status === 502 || resp.status === 503 || resp.status === 504;
      if (isTransientGateway && attempt < maxAttempts - 1 && !signal?.aborted) {
        await new Promise((resolve) => setTimeout(resolve, 400));
        continue;
      }
      const errMsg =
        payload && typeof payload === 'object' && 'error' in payload && typeof (payload as { error: unknown }).error === 'string'
          ? (payload as { error: string }).error
          : isTransientGateway
          ? `Server returned a temporary gateway error (HTTP ${resp.status}). Please retry in a moment.`
          : `Request failed (HTTP ${resp.status})`;
      throw new Error(errMsg);
    }
    return payload as T;
  }
  throw new Error('Request failed after retry.');
}

export function isSafeHttpsUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('/api/catalog/') || trimmed.startsWith('/api/original/')) &&
    !trimmed.includes('..') &&
    !trimmed.startsWith('//')
  ) {
    return trimmed;
  }
  if (!trimmed.startsWith('https://')) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export function isNumericSubjectId(raw: string): boolean {
  return /^[0-9a-fA-F]{24}$/.test(raw.trim()) || /^\d{5,30}$/.test(raw.trim());
}

export function getCatalogStatus(signal?: AbortSignal): Promise<MediaStatusResponse> {
  return fetchJson<MediaStatusResponse>('/api/catalog/status', signal);
}

export function getCatalogHome(signal?: AbortSignal): Promise<MediaHomeResponse> {
  return fetchJson<MediaHomeResponse>('/api/catalog/home', signal);
}

export interface CatalogFilters {
  sort?: CatalogSort;
  genre?: string;
  country?: string;
  year?: string;
  language?: string;
  vj?: string;
}

export function getCatalogFacets(signal?: AbortSignal): Promise<MediaFacetsResponse> {
  return fetchJson<MediaFacetsResponse>('/api/catalog/facets', signal);
}

function buildCatalogParams(page: number, filters: CatalogSort | CatalogFilters, perPage: number): string {
  const f: CatalogFilters = typeof filters === 'string' ? { sort: filters } : filters;
  const params = new URLSearchParams({
    page: String(page),
    per_page: String(perPage),
    sort: f.sort || 'RECOMMEND',
  });
  if (f.genre && f.genre !== 'ALL') params.set('genre', f.genre);
  if (f.country && f.country !== 'ALL') params.set('country', f.country);
  if (f.year && f.year !== 'ALL') params.set('year', f.year);
  if (f.language && f.language !== 'ALL') params.set('language', f.language);
  if (f.vj && f.vj !== 'ALL') params.set('vj', f.vj);
  return params.toString();
}

export function getCatalogMovies(
  page = 1,
  filters: CatalogSort | CatalogFilters = 'RECOMMEND',
  perPage = 24,
  signal?: AbortSignal
): Promise<MediaCatalogResponse> {
  return fetchJson<MediaCatalogResponse>(
    `/api/catalog/movies?${buildCatalogParams(page, filters, perPage)}`,
    signal
  );
}

export function getCatalogSeries(
  page = 1,
  filters: CatalogSort | CatalogFilters = 'RECOMMEND',
  perPage = 24,
  signal?: AbortSignal
): Promise<MediaCatalogResponse> {
  return fetchJson<MediaCatalogResponse>(
    `/api/catalog/tv-series?${buildCatalogParams(page, filters, perPage)}`,
    signal
  );
}

export function searchCatalog(
  query: string,
  page = 1,
  perPage = 20,
  signal?: AbortSignal,
  type?: 'movie' | 'series'
): Promise<MediaSearchResponse> {
  const params = new URLSearchParams({
    q: query,
    page: String(page),
    per_page: String(perPage),
  });
  if (type) params.set('type', type);
  return fetchJson<MediaSearchResponse>(`/api/catalog/search?${params.toString()}`, signal);
}

export async function getCatalogSuggestions(
  query: string,
  signal?: AbortSignal
): Promise<MediaSuggestion[]> {
  if (query.trim().length < 2) return [];
  const params = new URLSearchParams({ q: query.trim() });
  const data = await fetchJson<{ suggestions?: MediaSuggestion[] }>(
    `/api/catalog/search/suggest?${params.toString()}`,
    signal
  );
  return Array.isArray(data.suggestions) ? data.suggestions : [];
}

export function getCatalogDetail(
  subjectId: string,
  signal?: AbortSignal
): Promise<MediaDetail> {
  return fetchJson<MediaDetail>(`/api/catalog/detail/${encodeURIComponent(subjectId)}`, signal);
}

export function getCatalogEpisodes(
  subjectId: string,
  signal?: AbortSignal
): Promise<MediaEpisodesResponse> {
  return fetchJson<MediaEpisodesResponse>(
    `/api/catalog/episodes/${encodeURIComponent(subjectId)}`,
    signal
  );
}

export function getCatalogStreams(
  subjectId: string,
  season = 0,
  episode = 0,
  detailPath = '',
  signal?: AbortSignal
): Promise<MediaStreamsResponse> {
  const params = new URLSearchParams({
    se: String(season),
    ep: String(episode),
  });
  if (detailPath) params.set('detail_path', detailPath);
  const key = makeTranslatedStreamKey(subjectId, season, episode);
  return fetchWithStreamCache(
    key,
    () =>
      fetchJson<MediaStreamsResponse>(
        `/api/catalog/stream/${encodeURIComponent(subjectId)}?${params.toString()}`,
        signal
      ),
    signal
  );
}

export function getCatalogCaptions(
  subjectId: string,
  season = 0,
  episode = 0,
  streamId?: string,
  signal?: AbortSignal
): Promise<MediaCaptionsResponse> {
  const params = new URLSearchParams({
    se: String(season),
    ep: String(episode),
  });
  if (streamId) params.set('stream_id', streamId);
  return fetchJson<MediaCaptionsResponse>(
    `/api/catalog/stream/${encodeURIComponent(subjectId)}/captions?${params.toString()}`,
    signal
  );
}

export function formatDuration(seconds: number | null | undefined): string | null {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return null;
  const totalMin = Math.round(seconds / 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export function formatClockTime(seconds: number | null | undefined): string {
  if (!seconds || !Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

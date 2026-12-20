import type {
  MediaCaptionsResponse,
  MediaDetail,
  MediaEpisodesResponse,
  MediaItem,
  MediaStreamsResponse,
  MediaSuggestion,
} from '../types/media';
import { fetchWithStreamCache, makeOriginalStreamKey } from './streamPrefetch';

export type OriginalTypeFilter = 'all' | 'movie' | 'tv' | 'animation';
export type OriginalSortOption = 'Hottest' | 'Latest' | 'ForYou' | 'Rating';

export interface OriginalFiltersResponse {
  genres: string[];
  countries: string[];
  years: string[];
  sortOptions: string[];
}

export interface OriginalBrowseResponse {
  page: number;
  limit: number;
  hasMore: boolean;
  items: MediaItem[];
}

export interface OriginalSearchResponse {
  query: string;
  count: number;
  total: number;
  results: MediaItem[];
}

async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const resp = await fetch(url, { signal });
  const body = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const msg =
      body && typeof body === 'object' && 'error' in body && typeof (body as { error?: unknown }).error === 'string'
        ? (body as { error: string }).error
        : `Request failed (HTTP ${resp.status})`;
    throw new Error(msg);
  }
  return body as T;
}

export interface OriginalTrendingResponse {
  count: number;
  items: MediaItem[];
}

export function getOriginalFilters(signal?: AbortSignal): Promise<OriginalFiltersResponse> {
  return fetchJson<OriginalFiltersResponse>('/api/original/filters', signal);
}

export function getOriginalTrending(
  limit = 18,
  signal?: AbortSignal
): Promise<OriginalTrendingResponse> {
  return fetchJson<OriginalTrendingResponse>(
    `/api/original/trending?limit=${Math.max(1, Math.min(50, limit))}`,
    signal
  );
}

export function getOriginalBrowse(
  opts: {
    type?: OriginalTypeFilter;
    genre?: string;
    country?: string;
    year?: string;
    sort?: OriginalSortOption;
    page?: number;
    limit?: number;
  } = {},
  signal?: AbortSignal
): Promise<OriginalBrowseResponse> {
  const params = new URLSearchParams({
    type: opts.type || 'all',
    sort: opts.sort || 'Hottest',
    page: String(opts.page || 1),
    limit: String(opts.limit || 24),
  });
  if (opts.genre && opts.genre !== 'ALL') params.set('genre', opts.genre);
  if (opts.country && opts.country !== 'ALL') params.set('country', opts.country);
  if (opts.year && opts.year !== 'ALL') params.set('year', opts.year);
  return fetchJson<OriginalBrowseResponse>(`/api/original/browse?${params.toString()}`, signal);
}

export function searchOriginal(
  query: string,
  limit = 30,
  country?: string,
  signal?: AbortSignal
): Promise<OriginalSearchResponse> {
  const params = new URLSearchParams({ q: query, limit: String(limit) });
  if (country && country !== 'ALL') params.set('country', country);
  return fetchJson<OriginalSearchResponse>(`/api/original/search?${params.toString()}`, signal);
}

export async function getOriginalSuggestions(
  query: string,
  signal?: AbortSignal
): Promise<MediaSuggestion[]> {
  if (query.trim().length < 2) return [];
  const params = new URLSearchParams({ q: query.trim() });
  const data = await fetchJson<{ suggestions?: MediaSuggestion[] }>(
    `/api/original/search/suggest?${params.toString()}`,
    signal
  );
  return Array.isArray(data.suggestions) ? data.suggestions : [];
}

export function getOriginalDetail(
  detailPath: string,
  signal?: AbortSignal
): Promise<MediaDetail> {
  return fetchJson<MediaDetail>(`/api/original/details/${encodeURIComponent(detailPath)}`, signal);
}

export function getOriginalSeasons(
  detailPath: string,
  signal?: AbortSignal
): Promise<MediaEpisodesResponse> {
  return fetchJson<MediaEpisodesResponse>(
    `/api/original/seasons/${encodeURIComponent(detailPath)}`,
    signal
  );
}

export function getOriginalStreams(
  detailPath: string,
  isSeries: boolean,
  season = 1,
  episode = 1,
  signal?: AbortSignal
): Promise<MediaStreamsResponse> {
  const params = new URLSearchParams({
    type: isSeries ? 'tv' : 'movie',
    season: String(season),
    episode: String(episode),
  });
  const key = makeOriginalStreamKey(detailPath, isSeries, season, episode);
  return fetchWithStreamCache(
    key,
    () =>
      fetchJson<MediaStreamsResponse>(
        `/api/original/stream/${encodeURIComponent(detailPath)}?${params.toString()}`,
        signal
      ),
    signal
  );
}

export function getOriginalCaptions(
  detailPath: string,
  isSeries: boolean,
  season = 1,
  episode = 1,
  signal?: AbortSignal
): Promise<MediaCaptionsResponse> {
  const params = new URLSearchParams();
  if (isSeries && season >= 1 && episode >= 1) {
    params.set('season', String(season));
    params.set('episode', String(episode));
  }
  const qs = params.toString();
  return fetchJson<MediaCaptionsResponse>(
    `/api/original/captions/${encodeURIComponent(detailPath)}${qs ? `?${qs}` : ''}`,
    signal
  );
}

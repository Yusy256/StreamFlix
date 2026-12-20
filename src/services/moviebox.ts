import type {
  CatalogSort,
  MovieBoxCaptionsResponse,
  MovieBoxCatalogResponse,
  MovieBoxDetail,
  MovieBoxEpisodesResponse,
  MovieBoxHomeResponse,
  MovieBoxSearchResponse,
  MovieBoxStatusResponse,
  MovieBoxStreamsResponse,
  MovieBoxSuggestion,
} from '../types/media';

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
  if (!trimmed.startsWith('https://')) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export function isNumericSubjectId(raw: string): boolean {
  return /^\d{5,30}$/.test(raw.trim());
}

export function getMovieBoxStatus(signal?: AbortSignal): Promise<MovieBoxStatusResponse> {
  return fetchJson<MovieBoxStatusResponse>('/api/moviebox/status', signal);
}

export function getMovieBoxHome(signal?: AbortSignal): Promise<MovieBoxHomeResponse> {
  return fetchJson<MovieBoxHomeResponse>('/api/moviebox/home', signal);
}

export interface CatalogFilters {
  sort?: CatalogSort;
  genre?: string;
  country?: string;
  year?: string;
  language?: string;
}

export function getMovieBoxCatalog(
  kind: 'movies' | 'tv-series',
  page = 1,
  filters: CatalogSort | CatalogFilters = 'RECOMMEND',
  perPage = 24,
  signal?: AbortSignal
): Promise<MovieBoxCatalogResponse> {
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
  return fetchJson<MovieBoxCatalogResponse>(`/api/moviebox/${kind}?${params.toString()}`, signal);
}

export function searchMovieBox(
  query: string,
  page = 1,
  perPage = 20,
  signal?: AbortSignal
): Promise<MovieBoxSearchResponse> {
  const params = new URLSearchParams({
    q: query,
    page: String(page),
    per_page: String(perPage),
  });
  return fetchJson<MovieBoxSearchResponse>(`/api/moviebox/search?${params.toString()}`, signal);
}

export async function getMovieBoxSuggestions(
  query: string,
  signal?: AbortSignal
): Promise<MovieBoxSuggestion[]> {
  if (query.trim().length < 2) return [];
  const params = new URLSearchParams({ q: query.trim() });
  const data = await fetchJson<{ suggestions?: MovieBoxSuggestion[] }>(
    `/api/moviebox/search/suggest?${params.toString()}`,
    signal
  );
  return Array.isArray(data.suggestions) ? data.suggestions : [];
}

export function getMovieBoxDetail(
  subjectId: string,
  signal?: AbortSignal
): Promise<MovieBoxDetail> {
  return fetchJson<MovieBoxDetail>(`/api/moviebox/detail/${encodeURIComponent(subjectId)}`, signal);
}

export function getMovieBoxEpisodes(
  subjectId: string,
  signal?: AbortSignal
): Promise<MovieBoxEpisodesResponse> {
  return fetchJson<MovieBoxEpisodesResponse>(
    `/api/moviebox/episodes/${encodeURIComponent(subjectId)}`,
    signal
  );
}

export function getMovieBoxStreams(
  subjectId: string,
  season = 0,
  episode = 0,
  detailPath = '',
  signal?: AbortSignal
): Promise<MovieBoxStreamsResponse> {
  const params = new URLSearchParams({
    se: String(season),
    ep: String(episode),
  });
  if (detailPath) params.set('detail_path', detailPath);
  return fetchJson<MovieBoxStreamsResponse>(
    `/api/moviebox/stream/${encodeURIComponent(subjectId)}?${params.toString()}`,
    signal
  );
}

export function getMovieBoxCaptions(
  subjectId: string,
  season = 0,
  episode = 0,
  streamId?: string,
  signal?: AbortSignal
): Promise<MovieBoxCaptionsResponse> {
  const params = new URLSearchParams({
    se: String(season),
    ep: String(episode),
  });
  if (streamId) params.set('stream_id', streamId);
  return fetchJson<MovieBoxCaptionsResponse>(
    `/api/moviebox/stream/${encodeURIComponent(subjectId)}/captions?${params.toString()}`,
    signal
  );
}

export function getSubtitleVttUrl(captionUrl: string, offsetSeconds = 0): string {
  const params = new URLSearchParams({ url: captionUrl });
  if (offsetSeconds !== 0) {
    params.set('offset', String(offsetSeconds));
  }
  return `/api/moviebox/subtitle?${params.toString()}`;
}

export function getProxiedVideoUrl(streamUrl: string): string {
  const params = new URLSearchParams({ url: streamUrl });
  return `/api/moviebox/video?${params.toString()}`;
}

export function getDownloadVideoUrl(streamUrl: string, filename: string): string {
  const params = new URLSearchParams({
    url: streamUrl,
    filename,
  });
  return `/api/moviebox/download?${params.toString()}`;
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

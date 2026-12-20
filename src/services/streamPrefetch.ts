import type { MediaItem, MediaStreamsResponse } from '../types/media';

const STREAM_PREFETCH_TTL_MS = 2 * 60 * 1000;
const STREAM_PREFETCH_MAX_ENTRIES = 60;

interface CachedStreamEntry {
  expiresAt: number;
  data: MediaStreamsResponse;
}

const streamResponseCache = new Map<string, CachedStreamEntry>();
const streamInflightMap = new Map<string, Promise<MediaStreamsResponse>>();

export function makeTranslatedStreamKey(subjectId: string, season: number, episode: number): string {
  return `translated:${subjectId}:${season}:${episode}`;
}

export function makeOriginalStreamKey(
  detailPath: string,
  isSeries: boolean,
  season: number,
  episode: number
): string {
  return `original:${detailPath}:${isSeries ? 'tv' : 'movie'}:${isSeries ? season : 0}:${isSeries ? episode : 0}`;
}

export function isOriginalMediaItem(item: Pick<MediaItem, 'catalog' | 'detail_path'>): boolean {
  if (item.catalog === 'original') return true;
  const dp = item.detail_path || '';
  return Boolean(dp && !/^[0-9a-fA-F]{24}$/.test(dp) && !/^\d{5,30}$/.test(dp));
}

export function getCachedStreamResponse(key: string): MediaStreamsResponse | null {
  const entry = streamResponseCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    streamResponseCache.delete(key);
    return null;
  }
  return entry.data;
}

export function setCachedStreamResponse(key: string, data: MediaStreamsResponse): void {
  if (!data || data.streams.length === 0) return;
  if (streamResponseCache.size >= STREAM_PREFETCH_MAX_ENTRIES) {
    const oldestKey = streamResponseCache.keys().next().value;
    if (oldestKey) streamResponseCache.delete(oldestKey);
  }
  streamResponseCache.set(key, {
    expiresAt: Date.now() + STREAM_PREFETCH_TTL_MS,
    data,
  });
}

export async function fetchWithStreamCache(
  key: string,
  fetcher: () => Promise<MediaStreamsResponse>,
  signal?: AbortSignal
): Promise<MediaStreamsResponse> {
  const cached = getCachedStreamResponse(key);
  if (cached) return cached;

  const inflight = streamInflightMap.get(key);
  if (inflight) return inflight;

  const promise = fetcher()
    .then((data) => {
      setCachedStreamResponse(key, data);
      return data;
    })
    .finally(() => {
      streamInflightMap.delete(key);
    });

  // Only share the inflight request across callers if it isn't bound to a single aborted signal
  if (!signal) {
    streamInflightMap.set(key, promise);
  } else {
    streamInflightMap.set(key, promise);
    signal.addEventListener(
      'abort',
      () => {
        if (streamInflightMap.get(key) === promise) {
          streamInflightMap.delete(key);
        }
      },
      { once: true }
    );
  }

  return promise;
}

/**
 * Quietly warms both the client stream cache and server-side token/CDN redirect cache
 * when the user hovers or focuses a poster card.
 */
export function prefetchStreamForItem(item: MediaItem): void {
  const isSeries = item.subject_type === 2 || item.type === 'Series';
  const original = isOriginalMediaItem(item);

  if (original) {
    const detailPath = item.detail_path || item.subject_id;
    if (!detailPath) return;
    const se = isSeries ? 1 : 0;
    const ep = isSeries ? 1 : 0;
    const key = makeOriginalStreamKey(detailPath, isSeries, se, ep);
    if (getCachedStreamResponse(key) || streamInflightMap.has(key)) return;

    const params = new URLSearchParams({
      type: isSeries ? 'tv' : 'movie',
      season: String(Math.max(1, se)),
      episode: String(Math.max(1, ep)),
    });
    const url = `/api/original/stream/${encodeURIComponent(detailPath)}?${params.toString()}`;
    void fetchWithStreamCache(key, async () => {
      const resp = await fetch(url);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return (await resp.json()) as MediaStreamsResponse;
    }).catch(() => {
      // Best-effort hover prefetch — ignore transient failures silently
    });
    return;
  }

  const subjectId = item.subject_id;
  if (!subjectId) return;
  const se = isSeries ? 1 : 0;
  const ep = isSeries ? 1 : 0;
  const key = makeTranslatedStreamKey(subjectId, se, ep);
  if (getCachedStreamResponse(key) || streamInflightMap.has(key)) return;

  const params = new URLSearchParams({ se: String(se), ep: String(ep) });
  if (item.detail_path) params.set('detail_path', item.detail_path);
  const url = `/api/catalog/stream/${encodeURIComponent(subjectId)}?${params.toString()}`;
  void fetchWithStreamCache(key, async () => {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return (await resp.json()) as MediaStreamsResponse;
  }).catch(() => {
    // Best-effort hover prefetch — ignore transient failures silently
  });
}

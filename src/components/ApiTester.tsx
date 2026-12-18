import React, { useCallback, useState } from 'react';
import { Check, Copy, Loader2, Play } from 'lucide-react';
import type { MovieBoxItem } from '../types/media';

interface ApiTesterProps {
  onOpenInPlayer: (item: MovieBoxItem, season?: number, episode?: number) => void;
}

interface PresetEndpoint {
  label: string;
  description: string;
  path: string;
  group: 'Movie Flow' | 'TV Series Flow' | 'Catalog & Search';
}

const PRESET_ENDPOINTS: PresetEndpoint[] = [
  {
    group: 'Movie Flow',
    label: 'Search Avatar',
    description: 'Search titles & get subject_id',
    path: '/api/moviebox/search?q=Avatar',
  },
  {
    group: 'Movie Flow',
    label: 'Avatar Detail',
    description: 'Metadata, synopsis, dubs & detail_path',
    path: '/api/moviebox/detail/8906247916759695608',
  },
  {
    group: 'Movie Flow',
    label: 'Avatar 1080p Streams',
    description: 'Direct MP4 & decoded DASH manifest',
    path: '/api/stream/8906247916759695608',
  },
  {
    group: 'Movie Flow',
    label: 'Avatar Subtitles',
    description: 'Multi-language SRT/VTT caption tracks',
    path: '/api/stream/8906247916759695608/captions',
  },
  {
    group: 'TV Series Flow',
    label: 'Search Breaking Bad',
    description: 'Find TV series subject_id',
    path: '/api/moviebox/search?q=Breaking+Bad',
  },
  {
    group: 'TV Series Flow',
    label: 'Breaking Bad Episodes',
    description: 'Seasons & episode counts',
    path: '/api/moviebox/episodes/6207982430134357800',
  },
  {
    group: 'TV Series Flow',
    label: 'Breaking Bad S1E1 Streams',
    description: 'Resolve Season 1, Episode 1',
    path: '/api/stream/6207982430134357800?se=1&ep=1',
  },
  {
    group: 'TV Series Flow',
    label: 'Breaking Bad S1E2 Streams',
    description: 'Resolve Season 1, Episode 2',
    path: '/api/stream/6207982430134357800?se=1&ep=2',
  },
  {
    group: 'TV Series Flow',
    label: 'Breaking Bad S1E1 Captions',
    description: 'Subtitles for Season 1, Episode 1',
    path: '/api/stream/6207982430134357800/captions?se=1&ep=1',
  },
  {
    group: 'Catalog & Search',
    label: 'Suggest: Avatar',
    description: 'Autocomplete suggestions',
    path: '/api/moviebox/search/suggest?q=Avatar',
  },
  {
    group: 'Catalog & Search',
    label: 'Movies Page 1',
    description: 'channelId=1 filtered pure movies',
    path: '/api/moviebox/movies?page=1',
  },
  {
    group: 'Catalog & Search',
    label: 'TV Series Page 1',
    description: 'channelId=2 filtered pure TV series',
    path: '/api/moviebox/tv-series?page=1',
  },
  {
    group: 'Catalog & Search',
    label: 'Home Feed',
    description: 'Featured banners & curated shelves',
    path: '/api/moviebox/home',
  },
];

const AVATAR_ITEM: MovieBoxItem = {
  subject_id: '8906247916759695608',
  title: 'Avatar',
  type: 'Movie',
  subject_type: 1,
  release_date: '2009-12-18',
  year: '2009',
  imdb_rating: '7.9',
  genre: 'Action, Adventure, Fantasy',
  country: 'United States',
  cover: null,
  detail_path: 'avatar-WLDIi21IUBa',
  language: 'English',
  duration: null,
};

const BREAKING_BAD_ITEM: MovieBoxItem = {
  subject_id: '6207982430134357800',
  title: 'Breaking Bad',
  type: 'Series',
  subject_type: 2,
  release_date: '2008-01-20',
  year: '2008',
  imdb_rating: '9.5',
  genre: 'Crime, Drama, Thriller',
  country: 'United States',
  cover: null,
  detail_path: null,
  language: 'English',
  duration: null,
};

export const ApiTester: React.FC<ApiTesterProps> = ({ onOpenInPlayer }) => {
  const [endpointInput, setEndpointInput] = useState('/api/stream/8906247916759695608');
  const [activePath, setActivePath] = useState<string | null>(null);
  const [status, setStatus] = useState<number | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [responseText, setResponseText] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const runRequest = useCallback(async (rawPath: string) => {
    const trimmed = rawPath.trim();
    if (!trimmed.startsWith('/api/')) {
      setError('Endpoint path must start with /api/ to query this server.');
      return;
    }
    setEndpointInput(trimmed);
    setActivePath(trimmed);
    setLoading(true);
    setError(null);
    setStatus(null);
    setLatencyMs(null);

    const started = performance.now();
    try {
      const resp = await fetch(trimmed);
      const elapsed = Math.round(performance.now() - started);
      setStatus(resp.status);
      setLatencyMs(elapsed);
      const text = await resp.text();
      try {
        const parsed = JSON.parse(text);
        setResponseText(JSON.stringify(parsed, null, 2));
      } catch {
        setResponseText(text);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed.');
      setResponseText('');
    } finally {
      setLoading(false);
    }
  }, []);

  const copyText = useCallback(async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1800);
    } catch {
      setCopiedKey(null);
    }
  }, []);

  const groups: PresetEndpoint['group'][] = [
    'Movie Flow',
    'TV Series Flow',
    'Catalog & Search',
  ];

  return (
    <div className="mx-auto max-w-[1360px] px-4 pb-16 pt-8 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-6">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-white">
            MovieBox API Tester
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm text-zinc-400">
            Test every live MovieBox 2.5.0 endpoint inline and compare raw JSON responses for
            movies, TV series episodes, signed DASH policies, and subtitle tracks.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onOpenInPlayer(AVATAR_ITEM)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#12151C] px-3 py-2 text-xs font-medium text-zinc-100 transition-colors hover:border-white/25 hover:bg-[#191D27]"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            Play Avatar
          </button>
          <button
            type="button"
            onClick={() => onOpenInPlayer(BREAKING_BAD_ITEM, 1, 1)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#12151C] px-3 py-2 text-xs font-medium text-zinc-100 transition-colors hover:border-white/25 hover:bg-[#191D27]"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            Play Breaking Bad S1E1
          </button>
        </div>
      </div>

      {/* Custom Request Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void runRequest(endpointInput);
        }}
        className="mt-6 flex flex-col gap-2 sm:flex-row"
      >
        <div className="flex flex-1 items-center rounded-lg border border-white/10 bg-[#0F1116] px-3 focus-within:border-indigo-500">
          <span className="mr-2 font-mono text-xs font-semibold text-emerald-400">GET</span>
          <input
            type="text"
            value={endpointInput}
            onChange={(e) => setEndpointInput(e.target.value)}
            placeholder="/api/stream/8906247916759695608"
            className="w-full bg-transparent py-2.5 font-mono text-xs text-zinc-100 placeholder-zinc-600 focus:outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-indigo-500 disabled:opacity-60"
        >
          {loading && <Loader2 className="h-4 w-4 animate-spin" />}
          Run Request
        </button>
      </form>

      {error && (
        <p className="mt-3 text-xs text-amber-400">{error}</p>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-[380px_1fr]">
        {/* Preset List */}
        <div className="space-y-5">
          {groups.map((group) => (
            <div key={group}>
              <h2 className="mb-2 font-mono text-[11px] font-medium uppercase tracking-[0.12em] text-zinc-500">
                {group}
              </h2>
              <div className="divide-y divide-white/[0.06] overflow-hidden rounded-xl border border-white/10 bg-[#0F1116]">
                {PRESET_ENDPOINTS.filter((p) => p.group === group).map((preset) => {
                  const isActive = activePath === preset.path;
                  return (
                    <button
                      key={preset.path}
                      type="button"
                      onClick={() => void runRequest(preset.path)}
                      className={`flex w-full items-start justify-between gap-3 px-3.5 py-2.5 text-left transition-colors ${
                        isActive ? 'bg-indigo-600/15' : 'hover:bg-white/[0.04]'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-zinc-100">{preset.label}</p>
                        <p className="mt-0.5 truncate font-mono text-[10px] text-zinc-500">
                          {preset.path}
                        </p>
                      </div>
                      <span className="mt-0.5 shrink-0 font-mono text-[10px] text-indigo-400">
                        Run
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        {/* JSON Response Inspector */}
        <div className="flex min-h-[420px] flex-col overflow-hidden rounded-xl border border-white/10 bg-[#0B0D12]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-3">
            <div className="flex items-center gap-3 font-mono text-xs tabular-nums">
              <span className="text-zinc-300">
                {activePath || 'Select an endpoint to inspect live JSON'}
              </span>
              {status !== null && (
                <span
                  className={
                    status >= 200 && status < 300 ? 'text-emerald-400' : 'text-amber-400'
                  }
                >
                  HTTP {status}
                </span>
              )}
              {latencyMs !== null && (
                <span className="text-zinc-500">{latencyMs} ms</span>
              )}
            </div>

            {responseText && (
              <button
                type="button"
                onClick={() => copyText(responseText, 'json')}
                className="inline-flex items-center gap-1 rounded border border-white/10 px-2.5 py-1 text-[11px] text-zinc-300 hover:border-white/25 hover:text-white"
              >
                {copiedKey === 'json' ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-400" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    Copy JSON
                  </>
                )}
              </button>
            )}
          </div>

          {loading ? (
            <div className="flex flex-1 items-center justify-center gap-2 text-sm text-zinc-400">
              <Loader2 className="h-5 w-5 animate-spin text-indigo-400" />
              Fetching live response...
            </div>
          ) : responseText ? (
            <pre className="max-h-[680px] flex-1 overflow-auto p-4 font-mono text-[11px] leading-relaxed text-zinc-200">
              {responseText}
            </pre>
          ) : (
            <div className="flex flex-1 items-center justify-center px-6 text-center text-sm text-zinc-500">
              Click any preset endpoint on the left or run a custom GET path above.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  Loader2,
  LogIn,
  Settings,
  X,
} from 'lucide-react';
import type {
  CatalogSort,
  MediaHomeResponse,
  MediaItem,
} from './types/media';
import {
  formatClockTime,
  getCatalogFacets,
  getCatalogHome,
  getCatalogMovies,
  getCatalogSeries,
  isNumericSubjectId,
  searchCatalog,
  type CatalogFilters,
} from './services/catalog';
import { PosterCard } from './components/PosterCard';
import { MediaPlayer } from './components/MediaPlayer';
import { HomeDashboard } from './components/HomeDashboard';
import { OriginalTab } from './components/OriginalTab';
import { SearchBar } from './components/SearchBar';
import { ProfileSettingsModal } from './components/ProfileSettingsModal';
import { useFirebase } from './contexts/FirebaseContext';
import { usePreferences } from './contexts/PreferencesContext';

type TabKey = 'home' | 'movies' | 'tv-series' | 'original' | 'mylist';

const SORT_OPTIONS: Array<{ value: CatalogSort; label: string }> = [
  { value: 'RECOMMEND', label: 'Featured' },
  { value: 'HOTTEST', label: 'Popular' },
  { value: 'LATEST', label: 'Latest' },
  { value: 'RATING', label: 'Top Rated' },
];

const FALLBACK_GENRE_OPTIONS = [
  'Action',
  'Adventure',
  'Animation',
  'Comedy',
  'Crime',
  'Documentary',
  'Drama',
  'Fantasy',
  'Horror',
  'Mystery',
  'Romance',
  'Sci-Fi',
  'Thriller',
];

const YEAR_OPTIONS = [
  'ALL',
  '2026',
  '2025',
  '2024',
  '2023',
  '2022',
  '2021',
  '2020',
  '2019',
  '2018',
  '2010s',
  '2000s',
];

const DEFAULT_FILTERS: Required<CatalogFilters> = {
  sort: 'RECOMMEND',
  genre: 'ALL',
  country: 'ALL',
  year: 'ALL',
  language: 'ALL',
  vj: 'ALL',
};

export default function App() {
  const {
    user,
    authReady,
    authBusy,
    authError,
    watchlist,
    watchProgress,
    watchlistIds,
    getProgressFor,
    signInWithGoogle,
    toggleWatchlist,
    deleteProgress,
  } = useFirebase();

  const {
    prefs,
    recentSearches,
    addRecentSearch,
    removeRecentSearch,
    clearRecentSearches,
    watchHistory,
    removeHistoryItem,
    clearWatchHistory,
  } = usePreferences();

  const [activeTab, setActiveTab] = useState<TabKey>('home');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [selectedItem, setSelectedItem] = useState<{
    item: MediaItem;
    season?: number;
    episode?: number;
  } | null>(null);

  // Dynamic facets from YOCINEMA API
  const [genreOptions, setGenreOptions] = useState<string[]>(['ALL', ...FALLBACK_GENRE_OPTIONS]);
  const [vjOptions, setVjOptions] = useState<string[]>(['ALL']);

  // Home Dashboard data: hero banners + Popular/Latest Movies & TV Series
  const [homeData, setHomeData] = useState<MediaHomeResponse | null>(null);
  const [homeLoading, setHomeLoading] = useState(true);
  const [homeError, setHomeError] = useState<string | null>(null);
  const [trendingMovies, setTrendingMovies] = useState<MediaItem[]>([]);
  const [trendingMoviesLoading, setTrendingMoviesLoading] = useState(true);
  const [latestMovies, setLatestMovies] = useState<MediaItem[]>([]);
  const [latestMoviesLoading, setLatestMoviesLoading] = useState(true);
  const [trendingSeries, setTrendingSeries] = useState<MediaItem[]>([]);
  const [trendingSeriesLoading, setTrendingSeriesLoading] = useState(true);
  const [latestSeries, setLatestSeries] = useState<MediaItem[]>([]);
  const [latestSeriesLoading, setLatestSeriesLoading] = useState(true);

  // Movies filtered catalog state
  const [moviesFilters, setMoviesFilters] = useState<Required<CatalogFilters>>(DEFAULT_FILTERS);
  const [moviesItems, setMoviesItems] = useState<MediaItem[]>([]);
  const [moviesPage, setMoviesPage] = useState(1);
  const [moviesTotal, setMoviesTotal] = useState(0);
  const [moviesLoading, setMoviesLoading] = useState(false);
  const [moviesError, setMoviesError] = useState<string | null>(null);

  // TV Series filtered catalog state
  const [seriesFilters, setSeriesFilters] = useState<Required<CatalogFilters>>(DEFAULT_FILTERS);
  const [seriesItems, setSeriesItems] = useState<MediaItem[]>([]);
  const [seriesPage, setSeriesPage] = useState(1);
  const [seriesTotal, setSeriesTotal] = useState(0);
  const [seriesLoading, setSeriesLoading] = useState(false);
  const [seriesError, setSeriesError] = useState<string | null>(null);

  // Home search state
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState<string | null>(null);
  const [searchResults, setSearchResults] = useState<MediaItem[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  // Movies tab search state
  const [moviesSearchInput, setMoviesSearchInput] = useState('');
  const [moviesSearchQuery, setMoviesSearchQuery] = useState<string | null>(null);
  const [moviesSearchResults, setMoviesSearchResults] = useState<MediaItem[]>([]);
  const [moviesSearchLoading, setMoviesSearchLoading] = useState(false);
  const [moviesSearchError, setMoviesSearchError] = useState<string | null>(null);

  // TV Series tab search state
  const [seriesSearchInput, setSeriesSearchInput] = useState('');
  const [seriesSearchQuery, setSeriesSearchQuery] = useState<string | null>(null);
  const [seriesSearchResults, setSeriesSearchResults] = useState<MediaItem[]>([]);
  const [seriesSearchLoading, setSeriesSearchLoading] = useState(false);
  const [seriesSearchError, setSeriesSearchError] = useState<string | null>(null);

  // Clean up legacy local storage once
  useEffect(() => {
    try {
      for (let i = localStorage.length - 1; i >= 0; i -= 1) {
        const key = localStorage.key(i);
        if (key && key.startsWith('yocinema_')) localStorage.removeItem(key);
      }
      if (typeof indexedDB !== 'undefined' && typeof indexedDB.deleteDatabase === 'function') {
        indexedDB.deleteDatabase('yocinema_axis_db');
        indexedDB.deleteDatabase('yocinema_catalog_db');
      }
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const loadHomeDashboard = useCallback(async () => {
    setHomeLoading(true);
    setTrendingMoviesLoading(true);
    setLatestMoviesLoading(true);
    setTrendingSeriesLoading(true);
    setLatestSeriesLoading(true);
    setHomeError(null);

    const [homeRes, tMoviesRes, lMoviesRes, tSeriesRes, lSeriesRes, facetsRes] =
      await Promise.allSettled([
        getCatalogHome(),
        getCatalogMovies(1, { sort: 'HOTTEST' }, 18),
        getCatalogMovies(1, { sort: 'LATEST' }, 18),
        getCatalogSeries(1, { sort: 'HOTTEST' }, 18),
        getCatalogSeries(1, { sort: 'LATEST' }, 18),
        getCatalogFacets(),
      ]);

    if (homeRes.status === 'fulfilled') setHomeData(homeRes.value);
    else setHomeData(null);
    setHomeLoading(false);

    if (tMoviesRes.status === 'fulfilled') setTrendingMovies(tMoviesRes.value.items);
    setTrendingMoviesLoading(false);

    if (lMoviesRes.status === 'fulfilled') setLatestMovies(lMoviesRes.value.items);
    setLatestMoviesLoading(false);

    if (tSeriesRes.status === 'fulfilled') setTrendingSeries(tSeriesRes.value.items);
    setTrendingSeriesLoading(false);

    if (lSeriesRes.status === 'fulfilled') setLatestSeries(lSeriesRes.value.items);
    setLatestSeriesLoading(false);

    if (facetsRes.status === 'fulfilled') {
      if (facetsRes.value.genres.length > 0) {
        setGenreOptions(['ALL', ...facetsRes.value.genres]);
      }
      if (facetsRes.value.vjs.length > 0) {
        setVjOptions(['ALL', ...facetsRes.value.vjs]);
      }
    }

    if (
      homeRes.status === 'rejected' &&
      tMoviesRes.status === 'rejected' &&
      lMoviesRes.status === 'rejected' &&
      tSeriesRes.status === 'rejected' &&
      lSeriesRes.status === 'rejected'
    ) {
      setHomeError('Unable to load catalog right now. Please try again.');
    }
  }, []);

  useEffect(() => {
    void loadHomeDashboard();
  }, [loadHomeDashboard]);

  const loadMovies = useCallback(
    async (page: number, filters: Required<CatalogFilters>, append: boolean) => {
      setMoviesLoading(true);
      setMoviesError(null);
      try {
        const data = await getCatalogMovies(page, filters, 24);
        setMoviesPage(data.page);
        setMoviesTotal(data.total);
        setMoviesItems((prev) => {
          if (!append) return data.items;
          const seen = new Set(prev.map((x) => x.subject_id));
          return [...prev, ...data.items.filter((x) => !seen.has(x.subject_id))];
        });
      } catch (err) {
        setMoviesError(err instanceof Error ? err.message : 'Failed to load movies.');
      } finally {
        setMoviesLoading(false);
      }
    },
    []
  );

  const loadSeries = useCallback(
    async (page: number, filters: Required<CatalogFilters>, append: boolean) => {
      setSeriesLoading(true);
      setSeriesError(null);
      try {
        const data = await getCatalogSeries(page, filters, 24);
        setSeriesPage(data.page);
        setSeriesTotal(data.total);
        setSeriesItems((prev) => {
          if (!append) return data.items;
          const seen = new Set(prev.map((x) => x.subject_id));
          return [...prev, ...data.items.filter((x) => !seen.has(x.subject_id))];
        });
      } catch (err) {
        setSeriesError(err instanceof Error ? err.message : 'Failed to load TV series.');
      } finally {
        setSeriesLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (activeTab === 'movies' && moviesItems.length === 0 && !moviesLoading) {
      void loadMovies(1, moviesFilters, false);
    }
  }, [activeTab, moviesItems.length, moviesLoading, moviesFilters, loadMovies]);

  useEffect(() => {
    if (activeTab === 'tv-series' && seriesItems.length === 0 && !seriesLoading) {
      void loadSeries(1, seriesFilters, false);
    }
  }, [activeTab, seriesItems.length, seriesLoading, seriesFilters, loadSeries]);

  const openDirectById = useCallback((trimmedId: string) => {
    setSelectedItem({
      item: {
        subject_id: trimmedId,
        title: `Title ${trimmedId}`,
        type: 'Series',
        subject_type: 2,
        release_date: null,
        year: null,
        imdb_rating: null,
        genre: null,
        country: null,
        cover: null,
        detail_path: null,
        language: null,
        duration: null,
      },
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const executeHomeSearch = useCallback(
    async (raw: string) => {
      const trimmed = raw.trim();
      if (!trimmed) return;
      setSelectedItem(null);
      setActiveTab('home');

      if (isNumericSubjectId(trimmed)) {
        setSearchQuery(null);
        openDirectById(trimmed);
        return;
      }

      addRecentSearch(trimmed);
      setSearchQuery(trimmed);
      setSearchLoading(true);
      setSearchError(null);
      try {
        const data = await searchCatalog(trimmed, 1, 24);
        setSearchResults(data.results);
      } catch (err) {
        setSearchError(err instanceof Error ? err.message : 'Search failed.');
        setSearchResults([]);
      } finally {
        setSearchLoading(false);
      }
    },
    [addRecentSearch, openDirectById]
  );

  const executeMoviesSearch = useCallback(
    async (raw: string) => {
      const trimmed = raw.trim();
      if (!trimmed) return;
      if (isNumericSubjectId(trimmed)) {
        openDirectById(trimmed);
        return;
      }
      addRecentSearch(trimmed);
      setMoviesSearchQuery(trimmed);
      setMoviesSearchLoading(true);
      setMoviesSearchError(null);
      try {
        const data = await searchCatalog(trimmed, 1, 24, undefined, 'movie');
        setMoviesSearchResults(data.results.filter((item) => item.subject_type === 1));
      } catch (err) {
        setMoviesSearchError(err instanceof Error ? err.message : 'Search failed.');
        setMoviesSearchResults([]);
      } finally {
        setMoviesSearchLoading(false);
      }
    },
    [addRecentSearch, openDirectById]
  );

  const executeSeriesSearch = useCallback(
    async (raw: string) => {
      const trimmed = raw.trim();
      if (!trimmed) return;
      if (isNumericSubjectId(trimmed)) {
        openDirectById(trimmed);
        return;
      }
      addRecentSearch(trimmed);
      setSeriesSearchQuery(trimmed);
      setSeriesSearchLoading(true);
      setSeriesSearchError(null);
      try {
        const data = await searchCatalog(trimmed, 1, 24, undefined, 'series');
        setSeriesSearchResults(data.results.filter((item) => item.subject_type === 2));
      } catch (err) {
        setSeriesSearchError(err instanceof Error ? err.message : 'Search failed.');
        setSeriesSearchResults([]);
      } finally {
        setSeriesSearchLoading(false);
      }
    },
    [addRecentSearch, openDirectById]
  );

  const openItem = useCallback(
    (item: MediaItem, season?: number, episode?: number) => {
      const saved = getProgressFor(item.subject_id);
      const startSe =
        season ?? (item.subject_type === 2 && saved && saved.season > 0 ? saved.season : undefined);
      const startEp =
        episode ?? (item.subject_type === 2 && saved && saved.episode > 0 ? saved.episode : undefined);
      setSelectedItem({ item, season: startSe, episode: startEp });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [getProgressFor]
  );

  const handleTabChange = (tab: TabKey) => {
    setActiveTab(tab);
    setSelectedItem(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const heroItems = useMemo(() => {
    const out: MediaItem[] = [];
    const seen = new Set<string>();
    const pushUnique = (item: MediaItem) => {
      if (!item.subject_id || seen.has(item.subject_id)) return;
      seen.add(item.subject_id);
      out.push(item);
    };
    for (const b of homeData?.banners ?? []) {
      if (b.banner_image || b.cover) pushUnique(b);
    }
    for (const t of [...trendingMovies, ...trendingSeries]) {
      if (out.length >= 8) break;
      if (t.cover) pushUnique(t);
    }
    return out.slice(0, 8);
  }, [homeData?.banners, trendingMovies, trendingSeries]);

  const seriesWatchlist = useMemo(() => watchlist, [watchlist]);

  const isOriginalDetailPath = (dp?: string | null) =>
    Boolean(dp && !/^[0-9a-fA-F]{24}$/.test(dp) && !/^\d{5,30}$/.test(dp));

  const recentlyWatchedItems = useMemo(() => {
    const byId = new Map<
      string,
      {
        subjectId: string;
        title: string;
        type: 'Movie' | 'Series';
        subjectType: 1 | 2;
        season: number;
        episode: number;
        cover: string | null;
        detailPath: string | null;
        year: string | null;
        imdbRating: string | null;
        completed: boolean;
        positionSec: number;
        durationSec: number;
        watchedAt: number;
        fromLocalHistory: boolean;
        fromCloudProgress: boolean;
      }
    >();

    for (const h of watchHistory) {
      if (!h.subjectId) continue;
      byId.set(h.subjectId, {
        subjectId: h.subjectId,
        title: h.title,
        type: h.type,
        subjectType: h.subjectType,
        season: h.season || 0,
        episode: h.episode || 0,
        cover: h.cover || null,
        detailPath: h.detailPath || null,
        year: h.year || null,
        imdbRating: h.imdbRating || null,
        completed: Boolean(h.completed),
        positionSec: 0,
        durationSec: 0,
        watchedAt: h.watchedAt || 0,
        fromLocalHistory: true,
        fromCloudProgress: false,
      });
    }

    for (const p of watchProgress) {
      if (!p.subjectId) continue;
      const cloudTime = (p.updatedAt?.seconds ?? 0) * 1000;
      const existing = byId.get(p.subjectId);
      if (!existing) {
        byId.set(p.subjectId, {
          subjectId: p.subjectId,
          title: p.title,
          type: p.type,
          subjectType: p.subjectType,
          season: p.season || 0,
          episode: p.episode || 0,
          cover: p.cover || null,
          detailPath: p.detailPath || null,
          year: p.year || null,
          imdbRating: p.imdbRating || null,
          completed: Boolean(p.completed),
          positionSec: p.positionSec || 0,
          durationSec: p.durationSec || 0,
          watchedAt: cloudTime,
          fromLocalHistory: false,
          fromCloudProgress: true,
        });
      } else {
        const useCloudMeta = cloudTime >= existing.watchedAt;
        byId.set(p.subjectId, {
          ...existing,
          title: useCloudMeta ? p.title || existing.title : existing.title,
          type: useCloudMeta ? p.type : existing.type,
          subjectType: useCloudMeta ? p.subjectType : existing.subjectType,
          season: useCloudMeta ? p.season || existing.season : existing.season,
          episode: useCloudMeta ? p.episode || existing.episode : existing.episode,
          cover: existing.cover || p.cover || null,
          detailPath: existing.detailPath || p.detailPath || null,
          year: existing.year || p.year || null,
          imdbRating: existing.imdbRating || p.imdbRating || null,
          completed: existing.completed || Boolean(p.completed),
          positionSec: p.positionSec || existing.positionSec,
          durationSec: p.durationSec || existing.durationSec,
          watchedAt: Math.max(existing.watchedAt, cloudTime),
          fromCloudProgress: true,
        });
      }
    }

    return Array.from(byId.values()).sort((a, b) => b.watchedAt - a.watchedAt);
  }, [watchHistory, watchProgress]);

  const activeContinueWatching = useMemo(
    () => watchProgress.filter((p) => !p.completed).slice(0, 12),
    [watchProgress]
  );

  const watchedCompletedIds = useMemo(() => {
    const ids = new Set<string>();
    for (const p of watchProgress) {
      if (p.completed) ids.add(p.subjectId);
    }
    for (const h of watchHistory) {
      if (h.completed) ids.add(h.subjectId);
    }
    return ids;
  }, [watchProgress, watchHistory]);

  const hasActiveFilter = (f: Required<CatalogFilters>) =>
    f.sort !== 'RECOMMEND' ||
    f.genre !== 'ALL' ||
    f.vj !== 'ALL' ||
    f.year !== 'ALL';

  const renderFilterBar = (
    filters: Required<CatalogFilters>,
    onChange: (next: Required<CatalogFilters>) => void
  ) => (
    <div className="mb-6 flex flex-wrap items-center gap-2.5 border-b border-white/10 pb-4">
      <select
        value={filters.sort}
        onChange={(e) => onChange({ ...filters, sort: e.target.value as CatalogSort })}
        aria-label="Sort"
        className="rounded-lg border border-white/[0.08] bg-[#0D0F14] px-3 py-1.5 text-xs text-zinc-100 transition-colors focus:border-amber-400/60 focus:outline-none"
      >
        {SORT_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <select
        value={filters.genre}
        onChange={(e) => onChange({ ...filters, genre: e.target.value })}
        aria-label="Genre"
        className="rounded-lg border border-white/[0.08] bg-[#0D0F14] px-3 py-1.5 text-xs text-zinc-100 transition-colors focus:border-amber-400/60 focus:outline-none"
      >
        {genreOptions.map((g) => (
          <option key={g} value={g}>
            {g === 'ALL' ? 'All Genres' : g}
          </option>
        ))}
      </select>
      {vjOptions.length > 1 && (
        <select
          value={filters.vj}
          onChange={(e) => onChange({ ...filters, vj: e.target.value })}
          aria-label="VJ Translator"
          className="rounded-lg border border-white/[0.08] bg-[#0D0F14] px-3 py-1.5 text-xs text-zinc-100 transition-colors focus:border-amber-400/60 focus:outline-none"
        >
          {vjOptions.map((v) => (
            <option key={v} value={v}>
              {v === 'ALL' ? 'All VJs' : `VJ ${v}`}
            </option>
          ))}
        </select>
      )}
      <select
        value={filters.year}
        onChange={(e) => onChange({ ...filters, year: e.target.value })}
        aria-label="Year"
        className="rounded-lg border border-white/[0.08] bg-[#0D0F14] px-3 py-1.5 text-xs text-zinc-100 transition-colors focus:border-amber-400/60 focus:outline-none"
      >
        {YEAR_OPTIONS.map((y) => (
          <option key={y} value={y}>
            {y === 'ALL' ? 'All Years' : y}
          </option>
        ))}
      </select>
      {hasActiveFilter(filters) && (
        <button
          type="button"
          onClick={() => onChange(DEFAULT_FILTERS)}
          className="text-xs font-medium text-amber-400 hover:text-amber-300"
        >
          Reset
        </button>
      )}
    </div>
  );

  const renderContinueSection = (catalogFilter?: 'original') => {
    const filteredList = catalogFilter === 'original'
      ? activeContinueWatching.filter((p) => {
          const dp = p.detailPath || '';
          return Boolean(dp && !/^[0-9a-fA-F]{24}$/.test(dp) && !/^\d{5,30}$/.test(dp));
        })
      : activeContinueWatching;
    if (!user || filteredList.length === 0) return null;
    return (
      <section>
        <div className="mb-4 flex items-baseline justify-between border-b border-white/[0.06] pb-3">
          <h2 className="text-xl font-semibold tracking-tight text-white">Continue Watching</h2>
          <span className="font-mono text-[11px] tabular-nums text-zinc-500">
            {filteredList.length} synced
          </span>
        </div>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
          {filteredList.map((p) => {
            const pct = p.durationSec > 0 ? Math.round((p.positionSec / p.durationSec) * 100) : 0;
            const label =
              p.subjectType === 2
                ? `S${p.season} E${p.episode} · ${formatClockTime(p.positionSec)}`
                : formatClockTime(p.positionSec);
            const item: MediaItem = {
              subject_id: p.subjectId,
              title: p.title,
              type: p.type,
              subject_type: p.subjectType,
              release_date: null,
              year: p.year || null,
              imdb_rating: p.imdbRating || null,
              genre: null,
              country: null,
              cover: p.cover || null,
              detail_path: p.detailPath || null,
              language: null,
              duration: p.durationSec || null,
              catalog: catalogFilter === 'original' ? 'original' : undefined,
            };
            return (
              <div key={p.subjectId} className="group/cw relative">
                <PosterCard
                  item={item}
                  onSelect={() => openItem(item, p.season, p.episode)}
                  progressPercent={pct}
                  subtitleLabel={label}
                />
                <button
                  type="button"
                  onClick={() => void deleteProgress(p.subjectId)}
                  aria-label={`Remove ${p.title} from Continue Watching`}
                  className="absolute left-2 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-lg bg-[#060709]/75 text-zinc-300 opacity-90 backdrop-blur-md transition-all hover:bg-[#060709] hover:text-white sm:opacity-0 sm:group-hover/cw:opacity-100 sm:focus:opacity-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      </section>
    );
  };

  const renderRecentlyWatchedSection = (options?: {
    catalogFilter?: 'original';
    limit?: number;
    showViewAll?: boolean;
  }) => {
    const filteredList =
      options?.catalogFilter === 'original'
        ? recentlyWatchedItems.filter((item) => isOriginalDetailPath(item.detailPath))
        : recentlyWatchedItems;
    const displayList = options?.limit ? filteredList.slice(0, options.limit) : filteredList;
    if (displayList.length === 0) return null;

    return (
      <section aria-labelledby="recently-watched-heading">
        <div className="mb-4 flex items-center justify-between gap-4 border-b border-white/[0.06] pb-3">
          <div className="flex items-baseline gap-2.5">
            <h2 id="recently-watched-heading" className="text-xl font-semibold tracking-tight text-white">
              Recently Watched
            </h2>
            <span className="font-mono text-[11px] tabular-nums text-zinc-500">
              {filteredList.length} watched
            </span>
          </div>
          {options?.showViewAll && filteredList.length > 0 && (
            <button
              type="button"
              onClick={() => handleTabChange('mylist')}
              className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-medium text-zinc-400 transition-colors hover:text-amber-400"
            >
              View all
            </button>
          )}
        </div>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
          {displayList.map((h) => {
            const pct =
              !h.completed && h.durationSec > 0
                ? Math.round((h.positionSec / h.durationSec) * 100)
                : undefined;
            const isWatched = h.completed || watchedCompletedIds.has(h.subjectId);
            const label =
              h.subjectType === 2 && h.season > 0 && h.episode > 0
                ? `S${h.season} E${h.episode}${isWatched ? ' · Watched' : ''}`
                : isWatched
                ? 'Watched'
                : h.type;
            const item: MediaItem = {
              subject_id: h.subjectId,
              title: h.title,
              type: h.type,
              subject_type: h.subjectType,
              release_date: null,
              year: h.year || null,
              imdb_rating: h.imdbRating || null,
              genre: null,
              country: null,
              cover: h.cover || null,
              detail_path: h.detailPath || null,
              language: null,
              duration: h.durationSec || null,
              catalog: isOriginalDetailPath(h.detailPath) ? 'original' : undefined,
            };
            return (
              <div key={h.subjectId} className="group/recent relative">
                <PosterCard
                  item={item}
                  onSelect={() => openItem(item, h.season || undefined, h.episode || undefined)}
                  isWatched={isWatched}
                  progressPercent={pct}
                  subtitleLabel={label}
                />
                <button
                  type="button"
                  onClick={() => {
                    if (h.fromLocalHistory) removeHistoryItem(h.subjectId);
                    if (h.fromCloudProgress) void deleteProgress(h.subjectId);
                  }}
                  aria-label={`Remove ${h.title} from Recently Watched`}
                  className="absolute left-2 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-lg bg-[#060709]/75 text-zinc-300 opacity-90 backdrop-blur-md transition-all hover:bg-[#060709] hover:text-white sm:opacity-0 sm:group-hover/recent:opacity-100 sm:focus:opacity-100"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      </section>
    );
  };

  const userInitial = (user?.displayName || user?.email || 'M').slice(0, 1).toUpperCase();

  return (
    <div className="flex min-h-screen flex-col bg-[#060709] text-[#F4F4F5]">
      {/* Sticky Smoked-Glass Header */}
      <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-[#060709]/80 backdrop-blur-xl">
        <div className="flex h-16 w-full items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <button
            type="button"
            onClick={() => {
              setSearchQuery(null);
              handleTabChange('home');
            }}
            className="shrink-0 whitespace-nowrap text-lg font-extrabold tracking-[-0.03em] text-white transition-opacity hover:opacity-85"
          >
            Movie<span className="text-amber-400">Stream</span>
          </button>

          <nav className="hidden items-center gap-6 md:flex">
            {(
              [
                { key: 'home', label: 'Home' },
                { key: 'movies', label: 'Movies' },
                { key: 'tv-series', label: 'TV Series' },
                { key: 'original', label: 'Non-Translated' },
                { key: 'mylist', label: 'My List' },
              ] as Array<{ key: TabKey; label: string }>
            ).map((nav) => {
              const active = !selectedItem && activeTab === nav.key;
              return (
                <button
                  key={nav.key}
                  type="button"
                  onClick={() => handleTabChange(nav.key)}
                  className={`relative whitespace-nowrap py-1 text-sm font-medium transition-colors ${
                    active ? 'text-white' : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  {nav.label}
                  {active && (
                    <span className="absolute inset-x-0 -bottom-[20px] h-[2px] rounded-full bg-amber-400" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Right: Profile Settings / Google Account */}
          <div className="flex shrink-0 items-center gap-2">
            {!authReady ? (
              <div className="h-8 w-24" />
            ) : user ? (
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                aria-label="Open profile settings"
                className="inline-flex h-8 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border border-white/[0.08] bg-[#0D0F14] pl-1.5 pr-2.5 text-xs font-medium text-zinc-100 transition-colors hover:border-white/20 hover:text-white"
              >
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-amber-500/25 text-[11px] font-bold text-amber-200">
                  {userInitial}
                </span>
                <span className="max-w-[100px] truncate">
                  {user.displayName?.split(' ')[0] || 'Profile'}
                </span>
                <Settings className="h-3.5 w-3.5 text-zinc-400" />
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setSettingsOpen(true)}
                  aria-label="Open profile settings"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/[0.08] bg-[#0D0F14] text-zinc-300 transition-colors hover:border-white/20 hover:text-white"
                >
                  <Settings className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={() => void signInWithGoogle()}
                  className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-amber-500 px-3 text-xs font-semibold text-[#060709] shadow-md shadow-amber-500/20 transition-colors hover:bg-amber-400 disabled:opacity-60"
                >
                  <LogIn className="h-3.5 w-3.5" />
                  Sign in
                </button>
              </>
            )}
          </div>
        </div>

        {/* Mobile Nav */}
        <div className="flex items-center gap-5 overflow-x-auto border-t border-white/[0.05] px-4 py-2 md:hidden">
          {(
            [
              { key: 'home', label: 'Home' },
              { key: 'movies', label: 'Movies' },
              { key: 'tv-series', label: 'TV Series' },
              { key: 'original', label: 'Non-Translated' },
              { key: 'mylist', label: 'My List' },
            ] as Array<{ key: TabKey; label: string }>
          ).map((nav) => {
            const active = !selectedItem && activeTab === nav.key;
            return (
              <button
                key={nav.key}
                type="button"
                onClick={() => handleTabChange(nav.key)}
                className={`whitespace-nowrap text-xs font-medium ${
                  active ? 'text-white' : 'text-zinc-500'
                }`}
              >
                {nav.label}
              </button>
            );
          })}
        </div>
      </header>

      {authError && (
        <div className="border-b border-amber-500/20 bg-amber-500/10 px-4 py-2 text-center text-xs text-amber-200">
          {authError}
        </div>
      )}

      {/* Main */}
      <main className="flex-1">
        {selectedItem ? (
          <MediaPlayer
            initialItem={selectedItem.item}
            initialSeason={selectedItem.season}
            initialEpisode={selectedItem.episode}
            onBack={() => setSelectedItem(null)}
          />
        ) : activeTab === 'movies' ? (
          <div className="w-full px-4 pb-16 pt-6 sm:px-6 lg:px-8">
            <div className="mb-4 flex items-baseline justify-between">
              <h1 className="text-2xl font-semibold tracking-tight text-white">Movies</h1>
              <span className="font-mono text-xs tabular-nums text-zinc-500">
                {moviesSearchQuery
                  ? `${moviesSearchResults.length} found`
                  : `${moviesItems.length}${moviesTotal > moviesItems.length ? ` of ${moviesTotal.toLocaleString()}` : ''}`}
              </span>
            </div>

            <SearchBar
              value={moviesSearchInput}
              onChange={setMoviesSearchInput}
              onSubmit={(q) => void executeMoviesSearch(q)}
              onClear={() => {
                setMoviesSearchQuery(null);
                setMoviesSearchResults([]);
                setMoviesSearchError(null);
              }}
              onOpenDirect={(item) => openItem(item)}
              recentSearches={recentSearches}
              onRemoveRecent={removeRecentSearch}
              onClearRecents={clearRecentSearches}
              placeholder="Search movies by title or ID..."
              filterType="Movie"
              className="mb-5"
            />

            {moviesSearchQuery ? (
              <section>
                <div className="mb-5 flex items-center justify-between border-b border-white/10 pb-3">
                  <h2 className="text-base font-semibold text-white">
                    Movie results for &ldquo;{moviesSearchQuery}&rdquo;
                  </h2>
                  <button
                    type="button"
                    onClick={() => {
                      setMoviesSearchQuery(null);
                      setMoviesSearchInput('');
                      setMoviesSearchResults([]);
                    }}
                    className="text-xs font-medium text-zinc-400 hover:text-white"
                  >
                    Back to Movies
                  </button>
                </div>
                {moviesSearchLoading ? (
                  <div className="flex items-center justify-center py-20 text-zinc-400">
                    <Loader2 className="mr-2 h-5 w-5 animate-spin text-amber-400" />
                    Searching movies...
                  </div>
                ) : moviesSearchError ? (
                  <p className="py-12 text-center text-sm text-amber-400">{moviesSearchError}</p>
                ) : moviesSearchResults.length === 0 ? (
                  <p className="py-16 text-center text-sm text-zinc-500">
                    No movies found for &ldquo;{moviesSearchQuery}&rdquo;.
                  </p>
                ) : (
                  <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                    {moviesSearchResults.map((item) => (
                      <PosterCard
                        key={item.subject_id}
                        item={item}
                        onSelect={(i) => openItem(i)}
                        isSaved={watchlistIds.has(item.subject_id)}
                        onToggleSave={(i) => void toggleWatchlist(i)}
                      />
                    ))}
                  </div>
                )}
              </section>
            ) : (
              <>
                {renderFilterBar(moviesFilters, (next) => {
                  setMoviesFilters(next);
                  void loadMovies(1, next, false);
                })}

                {moviesError && <p className="mb-4 text-sm text-amber-400">{moviesError}</p>}

                {moviesLoading && moviesItems.length === 0 ? (
                  <div className="flex items-center justify-center py-24 text-zinc-400">
                    <Loader2 className="mr-2 h-5 w-5 animate-spin text-amber-400" />
                    Loading movies...
                  </div>
                ) : moviesItems.length === 0 ? (
                  <p className="py-16 text-center text-sm text-zinc-500">
                    No movies matched these filters.
                  </p>
                ) : (
                  <>
                    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                      {moviesItems.map((item) => (
                        <PosterCard
                          key={item.subject_id}
                          item={item}
                          onSelect={(i) => openItem(i)}
                          isSaved={watchlistIds.has(item.subject_id)}
                          isWatched={watchedCompletedIds.has(item.subject_id)}
                          onToggleSave={(i) => void toggleWatchlist(i)}
                        />
                      ))}
                    </div>
                    {moviesItems.length < moviesTotal && (
                      <div className="mt-10 flex justify-center">
                        <button
                          type="button"
                          disabled={moviesLoading}
                          onClick={() => void loadMovies(moviesPage + 1, moviesFilters, true)}
                          className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#0D0F14] px-5 py-2.5 text-xs font-medium text-zinc-100 transition-colors hover:border-amber-400/40 hover:text-white disabled:opacity-50"
                        >
                          {moviesLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                          Load More Movies
                        </button>
                      </div>
                    )}
                  </>
                )}
              </>
            )}
          </div>
        ) : activeTab === 'tv-series' ? (
          <div className="w-full px-4 pb-16 pt-6 sm:px-6 lg:px-8">
            <div className="mb-4 flex items-baseline justify-between">
              <h1 className="text-2xl font-semibold tracking-tight text-white">TV Series</h1>
              <span className="font-mono text-xs tabular-nums text-zinc-500">
                {seriesSearchQuery
                  ? `${seriesSearchResults.length} found`
                  : `${seriesItems.length}${seriesTotal > seriesItems.length ? ` of ${seriesTotal.toLocaleString()}` : ''}`}
              </span>
            </div>

            <SearchBar
              value={seriesSearchInput}
              onChange={setSeriesSearchInput}
              onSubmit={(q) => void executeSeriesSearch(q)}
              onClear={() => {
                setSeriesSearchQuery(null);
                setSeriesSearchResults([]);
                setSeriesSearchError(null);
              }}
              onOpenDirect={(item) => openItem(item)}
              recentSearches={recentSearches}
              onRemoveRecent={removeRecentSearch}
              onClearRecents={clearRecentSearches}
              placeholder="Search TV series by title or ID..."
              filterType="Series"
              className="mb-5"
            />

            {seriesSearchQuery ? (
              <section>
                <div className="mb-5 flex items-center justify-between border-b border-white/10 pb-3">
                  <h2 className="text-base font-semibold text-white">
                    TV series results for &ldquo;{seriesSearchQuery}&rdquo;
                  </h2>
                  <button
                    type="button"
                    onClick={() => {
                      setSeriesSearchQuery(null);
                      setSeriesSearchInput('');
                      setSeriesSearchResults([]);
                    }}
                    className="text-xs font-medium text-zinc-400 hover:text-white"
                  >
                    Back to TV Series
                  </button>
                </div>
                {seriesSearchLoading ? (
                  <div className="flex items-center justify-center py-20 text-zinc-400">
                    <Loader2 className="mr-2 h-5 w-5 animate-spin text-amber-400" />
                    Searching TV series...
                  </div>
                ) : seriesSearchError ? (
                  <p className="py-12 text-center text-sm text-amber-400">{seriesSearchError}</p>
                ) : seriesSearchResults.length === 0 ? (
                  <p className="py-16 text-center text-sm text-zinc-500">
                    No TV series found for &ldquo;{seriesSearchQuery}&rdquo;.
                  </p>
                ) : (
                  <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                    {seriesSearchResults.map((item) => (
                      <PosterCard
                        key={item.subject_id}
                        item={item}
                        onSelect={(i) => openItem(i)}
                        isSaved={watchlistIds.has(item.subject_id)}
                        onToggleSave={(i) => void toggleWatchlist(i)}
                      />
                    ))}
                  </div>
                )}
              </section>
            ) : (
              <>
                {renderFilterBar(seriesFilters, (next) => {
                  setSeriesFilters(next);
                  void loadSeries(1, next, false);
                })}

                {seriesError && <p className="mb-4 text-sm text-amber-400">{seriesError}</p>}

                {seriesLoading && seriesItems.length === 0 ? (
                  <div className="flex items-center justify-center py-24 text-zinc-400">
                    <Loader2 className="mr-2 h-5 w-5 animate-spin text-amber-400" />
                    Loading TV series...
                  </div>
                ) : seriesItems.length === 0 ? (
                  <p className="py-16 text-center text-sm text-zinc-500">
                    No TV series matched these filters.
                  </p>
                ) : (
                  <>
                    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                      {seriesItems.map((item) => (
                        <PosterCard
                          key={item.subject_id}
                          item={item}
                          onSelect={(i) => openItem(i)}
                          isSaved={watchlistIds.has(item.subject_id)}
                          isWatched={watchedCompletedIds.has(item.subject_id)}
                          onToggleSave={(i) => void toggleWatchlist(i)}
                        />
                      ))}
                    </div>
                    {seriesItems.length < seriesTotal && (
                      <div className="mt-10 flex justify-center">
                        <button
                          type="button"
                          disabled={seriesLoading}
                          onClick={() => void loadSeries(seriesPage + 1, seriesFilters, true)}
                          className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#0D0F14] px-5 py-2.5 text-xs font-medium text-zinc-100 transition-colors hover:border-amber-400/40 hover:text-white disabled:opacity-50"
                        >
                          {seriesLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                          Load More TV Series
                        </button>
                      </div>
                    )}
                  </>
                )}
              </>
            )}
          </div>
        ) : activeTab === 'original' ? (
          <OriginalTab
            onSelect={(item) => openItem(item)}
            watchlistIds={watchlistIds}
            watchedIds={watchedCompletedIds}
            onToggleSave={(item) => void toggleWatchlist(item)}
            autoScrollEnabled={prefs.autoScrollHero}
            continueSection={renderContinueSection('original')}
            recentlyWatchedSection={renderRecentlyWatchedSection({
              catalogFilter: 'original',
              limit: 12,
              showViewAll: true,
            })}
          />
        ) : activeTab === 'mylist' ? (
          <div className="w-full px-4 pb-16 pt-6 sm:px-6 lg:px-8">
            <h1 className="mb-6 text-2xl font-semibold tracking-tight text-white">My List</h1>
            <div className="space-y-10">
              {!user ? (
                <div className="rounded-xl border border-white/[0.08] bg-[#0D0F14]/90 p-6 backdrop-blur-md sm:flex sm:items-center sm:justify-between sm:gap-6">
                  <div className="flex items-start gap-3.5">
                    <Bookmark className="mt-0.5 h-6 w-6 shrink-0 text-amber-400" />
                    <div>
                      <h2 className="text-base font-semibold text-white">Sync across devices</h2>
                      <p className="mt-1 text-sm text-zinc-400">
                        Sign in with Google to save titles and keep your resume timestamps synced
                        everywhere.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={authBusy}
                    onClick={() => void signInWithGoogle()}
                    className="mt-4 inline-flex shrink-0 items-center gap-2 rounded-lg bg-amber-500 px-5 py-2.5 text-sm font-semibold text-[#060709] shadow-lg shadow-amber-500/20 hover:bg-amber-400 disabled:opacity-60 sm:mt-0"
                  >
                    <LogIn className="h-4 w-4" />
                    Continue with Google
                  </button>
                </div>
              ) : (
                <>
                  {renderContinueSection()}
                  <section>
                    <div className="mb-4 flex items-baseline justify-between border-b border-white/[0.06] pb-3">
                      <h2 className="text-xl font-semibold tracking-tight text-white">Saved Titles</h2>
                      <span className="font-mono text-[11px] tabular-nums text-zinc-500">
                        {seriesWatchlist.length} saved
                      </span>
                    </div>
                    {seriesWatchlist.length === 0 ? (
                      <p className="py-12 text-center text-sm text-zinc-500">
                        Nothing saved yet. Click the bookmark icon on any poster or inside the player.
                      </p>
                    ) : (
                      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                        {seriesWatchlist.map((w) => {
                          const item: MediaItem = {
                            subject_id: w.subjectId,
                            title: w.title,
                            type: w.type,
                            subject_type: w.subjectType,
                            release_date: null,
                            year: w.year || null,
                            imdb_rating: w.imdbRating || null,
                            genre: w.genre || null,
                            country: w.country || null,
                            cover: w.cover || null,
                            detail_path: w.detailPath || null,
                            language: null,
                            duration: null,
                          };
                          return (
                            <PosterCard
                              key={w.subjectId}
                              item={item}
                              onSelect={(i) => openItem(i)}
                              isSaved
                              isWatched={watchedCompletedIds.has(w.subjectId)}
                              onToggleSave={(i) => void toggleWatchlist(i)}
                            />
                          );
                        })}
                      </div>
                    )}
                  </section>
                </>
              )}

              {/* Recently Watched (all watched movies & series for guests and signed-in users) */}
              <section>
                <div className="mb-4 flex items-baseline justify-between border-b border-white/[0.06] pb-3">
                  <h2 className="text-xl font-semibold tracking-tight text-white">Recently Watched</h2>
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-[11px] tabular-nums text-zinc-500">
                      {recentlyWatchedItems.length} watched
                    </span>
                    {recentlyWatchedItems.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          clearWatchHistory();
                          if (user) {
                            for (const p of watchProgress) {
                              void deleteProgress(p.subjectId);
                            }
                          }
                        }}
                        className="text-xs font-medium text-amber-400 hover:text-amber-300"
                      >
                        Clear history
                      </button>
                    )}
                  </div>
                </div>
                {recentlyWatchedItems.length === 0 ? (
                  <p className="py-10 text-center text-sm text-zinc-500">
                    Movies and TV series you open and watch will appear here automatically.
                  </p>
                ) : (
                  <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                    {recentlyWatchedItems.map((h) => {
                      const pct =
                        !h.completed && h.durationSec > 0
                          ? Math.round((h.positionSec / h.durationSec) * 100)
                          : undefined;
                      const isWatched = h.completed || watchedCompletedIds.has(h.subjectId);
                      const label =
                        h.subjectType === 2 && h.season > 0 && h.episode > 0
                          ? `S${h.season} E${h.episode}${isWatched ? ' · Watched' : ''}`
                          : isWatched
                          ? 'Watched'
                          : h.type;
                      const item: MediaItem = {
                        subject_id: h.subjectId,
                        title: h.title,
                        type: h.type,
                        subject_type: h.subjectType,
                        release_date: null,
                        year: h.year || null,
                        imdb_rating: h.imdbRating || null,
                        genre: null,
                        country: null,
                        cover: h.cover || null,
                        detail_path: h.detailPath || null,
                        language: null,
                        duration: h.durationSec || null,
                        catalog: isOriginalDetailPath(h.detailPath) ? 'original' : undefined,
                      };
                      return (
                        <div key={h.subjectId} className="group/recent relative">
                          <PosterCard
                            item={item}
                            onSelect={() => openItem(item, h.season || undefined, h.episode || undefined)}
                            isWatched={isWatched}
                            progressPercent={pct}
                            subtitleLabel={label}
                          />
                          <button
                            type="button"
                            onClick={() => {
                              if (h.fromLocalHistory) removeHistoryItem(h.subjectId);
                              if (h.fromCloudProgress) void deleteProgress(h.subjectId);
                            }}
                            aria-label={`Remove ${h.title} from Recently Watched`}
                            className="absolute left-2 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-lg bg-[#060709]/75 text-zinc-300 opacity-90 backdrop-blur-md transition-all hover:bg-[#060709] hover:text-white sm:opacity-0 sm:group-hover/recent:opacity-100 sm:focus:opacity-100"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          </div>
        ) : (
          <HomeDashboard
            heroItems={heroItems}
            trendingMovies={trendingMovies}
            latestMovies={latestMovies}
            trendingSeries={trendingSeries}
            latestSeries={latestSeries}
            loading={homeLoading}
            trendingMoviesLoading={trendingMoviesLoading}
            latestMoviesLoading={latestMoviesLoading}
            trendingSeriesLoading={trendingSeriesLoading}
            latestSeriesLoading={latestSeriesLoading}
            autoScrollEnabled={prefs.autoScrollHero}
            isPublicPreview={homeData?.hasApiKey === false}
            error={homeError}
            onRetry={() => void loadHomeDashboard()}
            onPlay={(item) => openItem(item)}
            watchlistIds={watchlistIds}
            onToggleSave={(item) => void toggleWatchlist(item)}
            onBrowseMovies={(sort) => {
              const next: Required<CatalogFilters> = { ...DEFAULT_FILTERS, sort };
              setMoviesFilters(next);
              setMoviesSearchQuery(null);
              setMoviesItems([]);
              handleTabChange('movies');
              void loadMovies(1, next, false);
            }}
            onBrowseSeries={(sort) => {
              const next: Required<CatalogFilters> = { ...DEFAULT_FILTERS, sort };
              setSeriesFilters(next);
              setSeriesSearchQuery(null);
              setSeriesItems([]);
              handleTabChange('tv-series');
              void loadSeries(1, next, false);
            }}
            continueSection={renderContinueSection()}
            recentlyWatchedSection={renderRecentlyWatchedSection({
              limit: 12,
              showViewAll: true,
            })}
            searchInput={searchInput}
            onSearchInputChange={setSearchInput}
            onExecuteSearch={(raw) => void executeHomeSearch(raw)}
            recentSearches={recentSearches}
            onRemoveRecent={removeRecentSearch}
            onClearRecents={clearRecentSearches}
            searchQuery={searchQuery}
            searchResults={searchResults}
            searchLoading={searchLoading}
            searchError={searchError}
            onClearSearch={() => {
              setSearchQuery(null);
              setSearchInput('');
              setSearchResults([]);
            }}
          />
        )}
      </main>

      {/* Footer */}
      <footer className="border-t border-white/[0.06] py-5">
        <div className="flex w-full flex-wrap items-center justify-between gap-3 px-4 text-xs text-zinc-500 sm:px-6 lg:px-8">
          <span>MovieStream</span>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="text-zinc-500 transition-colors hover:text-zinc-200"
            >
              Profile Settings
            </button>
          </div>
        </div>
      </footer>

      <ProfileSettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onOpenMyList={() => handleTabChange('mylist')}
      />
    </div>
  );
}

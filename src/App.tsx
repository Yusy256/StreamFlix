import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Loader2,
  LogIn,
  LogOut,
  X,
} from 'lucide-react';
import type {
  CatalogSort,
  MovieBoxHomeResponse,
  MovieBoxItem,
  MovieBoxSuggestion,
} from './types/media';
import {
  formatClockTime,
  getMovieBoxCatalog,
  getMovieBoxHome,
  getMovieBoxSuggestions,
  isNumericSubjectId,
  searchMovieBox,
  type CatalogFilters,
} from './services/moviebox';
import { PosterCard } from './components/PosterCard';
import { MovieBoxPlayer } from './components/MovieBoxPlayer';
import { ApiTester } from './components/ApiTester';
import { HomeDashboard } from './components/HomeDashboard';
import { useFirebase } from './contexts/FirebaseContext';

type TabKey = 'home' | 'movies' | 'tv-series' | 'mylist' | 'tester';

const SORT_OPTIONS: Array<{ value: CatalogSort; label: string }> = [
  { value: 'RECOMMEND', label: 'Recommended' },
  { value: 'HOTTEST', label: 'Popular' },
  { value: 'LATEST', label: 'Latest' },
  { value: 'RATING', label: 'Top Rated' },
];

const GENRE_OPTIONS = [
  'ALL',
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

const COUNTRY_OPTIONS = [
  'ALL',
  'United States',
  'United Kingdom',
  'South Korea',
  'Japan',
  'China',
  'India',
  'Nigeria',
  'France',
  'Spain',
  'Germany',
  'Canada',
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

const LANGUAGE_OPTIONS = [
  'ALL',
  'English',
  'Korean',
  'Japanese',
  'Chinese',
  'Hindi',
  'Spanish',
  'French',
  'German',
];

const DEFAULT_FILTERS: Required<CatalogFilters> = {
  sort: 'RECOMMEND',
  genre: 'ALL',
  country: 'ALL',
  year: 'ALL',
  language: 'ALL',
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
    signOutUser,
    toggleWatchlist,
    deleteProgress,
  } = useFirebase();

  const [activeTab, setActiveTab] = useState<TabKey>('home');
  const [selectedItem, setSelectedItem] = useState<{
    item: MovieBoxItem;
    season?: number;
    episode?: number;
  } | null>(null);

  // Home Dashboard data (featured banners, trending movies, latest movies, extra deduplicated shelves)
  const [homeData, setHomeData] = useState<MovieBoxHomeResponse | null>(null);
  const [homeLoading, setHomeLoading] = useState(true);
  const [homeError, setHomeError] = useState<string | null>(null);
  const [trendingMovies, setTrendingMovies] = useState<MovieBoxItem[]>([]);
  const [trendingLoading, setTrendingLoading] = useState(true);
  const [latestMovies, setLatestMovies] = useState<MovieBoxItem[]>([]);
  const [latestLoading, setLatestLoading] = useState(true);

  // Movies & TV Series filtered catalog state
  const [moviesFilters, setMoviesFilters] = useState<Required<CatalogFilters>>(DEFAULT_FILTERS);
  const [moviesItems, setMoviesItems] = useState<MovieBoxItem[]>([]);
  const [moviesPage, setMoviesPage] = useState(1);
  const [moviesTotal, setMoviesTotal] = useState(0);
  const [moviesLoading, setMoviesLoading] = useState(false);
  const [moviesError, setMoviesError] = useState<string | null>(null);

  const [seriesFilters, setSeriesFilters] = useState<Required<CatalogFilters>>(DEFAULT_FILTERS);
  const [seriesItems, setSeriesItems] = useState<MovieBoxItem[]>([]);
  const [seriesPage, setSeriesPage] = useState(1);
  const [seriesTotal, setSeriesTotal] = useState(0);
  const [seriesLoading, setSeriesLoading] = useState(false);
  const [seriesError, setSeriesError] = useState<string | null>(null);

  // Prominent search state
  const [searchInput, setSearchInput] = useState('');
  const [suggestions, setSuggestions] = useState<MovieBoxSuggestion[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [searchQuery, setSearchQuery] = useState<string | null>(null);
  const [searchResults, setSearchResults] = useState<MovieBoxItem[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);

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
    setTrendingLoading(true);
    setLatestLoading(true);
    setHomeError(null);

    const [homeRes, trendingRes, latestRes] = await Promise.allSettled([
      getMovieBoxHome(),
      getMovieBoxCatalog('movies', 1, { sort: 'HOTTEST' }, 18),
      getMovieBoxCatalog('movies', 1, { sort: 'LATEST' }, 18),
    ]);

    if (homeRes.status === 'fulfilled') {
      setHomeData(homeRes.value);
    } else {
      setHomeData(null);
    }
    setHomeLoading(false);

    if (trendingRes.status === 'fulfilled') {
      setTrendingMovies(trendingRes.value.items);
    }
    setTrendingLoading(false);

    if (latestRes.status === 'fulfilled') {
      setLatestMovies(latestRes.value.items);
    }
    setLatestLoading(false);

    if (
      homeRes.status === 'rejected' &&
      trendingRes.status === 'rejected' &&
      latestRes.status === 'rejected'
    ) {
      setHomeError('Unable to load MovieBox dashboard right now. Please try again.');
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
        const data = await getMovieBoxCatalog('movies', page, filters, 24);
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
        const data = await getMovieBoxCatalog('tv-series', page, filters, 24);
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

  // Debounced search autocomplete
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed.length < 2 || isNumericSubjectId(trimmed)) {
      setSuggestions([]);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      getMovieBoxSuggestions(trimmed, controller.signal)
        .then((list) => {
          if (!controller.signal.aborted) setSuggestions(list.slice(0, 7));
        })
        .catch(() => {
          if (!controller.signal.aborted) setSuggestions([]);
        });
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [searchInput]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const executeSearch = useCallback(async (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    setShowSuggestions(false);
    setSelectedItem(null);
    setActiveTab('home');

    if (isNumericSubjectId(trimmed)) {
      setSearchQuery(null);
      setSelectedItem({
        item: {
          subject_id: trimmed,
          title: `Title ${trimmed}`,
          type: 'Movie',
          subject_type: 0,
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
      return;
    }

    setSearchQuery(trimmed);
    setSearchLoading(true);
    setSearchError(null);
    try {
      const data = await searchMovieBox(trimmed, 1, 20);
      setSearchResults(data.results);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Search failed.');
      setSearchResults([]);
    } finally {
      setSearchLoading(false);
    }
  }, []);

  const openItem = useCallback(
    (item: MovieBoxItem, season?: number, episode?: number) => {
      setShowSuggestions(false);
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
    if (tab !== 'home') {
      setShowSuggestions(false);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const heroItems = useMemo(() => {
    const out: MovieBoxItem[] = [];
    const seen = new Set<string>();
    const pushUnique = (item: MovieBoxItem) => {
      if (!item.subject_id || seen.has(item.subject_id)) return;
      seen.add(item.subject_id);
      out.push(item);
    };
    for (const b of homeData?.banners ?? []) {
      if (b.banner_image || b.cover) pushUnique(b);
    }
    for (const t of trendingMovies) {
      if (out.length >= 8) break;
      if (t.cover) pushUnique(t);
    }
    return out.slice(0, 8);
  }, [homeData?.banners, trendingMovies]);

  const activeContinueWatching = useMemo(
    () => watchProgress.filter((p) => !p.completed).slice(0, 12),
    [watchProgress]
  );

  const hasActiveFilter = (f: Required<CatalogFilters>) =>
    f.sort !== 'RECOMMEND' ||
    f.genre !== 'ALL' ||
    f.country !== 'ALL' ||
    f.year !== 'ALL' ||
    f.language !== 'ALL';

  const renderFilterBar = (
    filters: Required<CatalogFilters>,
    onChange: (next: Required<CatalogFilters>) => void
  ) => (
    <div className="mb-6 flex flex-wrap items-center gap-2.5 border-b border-white/10 pb-4">
      <select
        value={filters.sort}
        onChange={(e) => onChange({ ...filters, sort: e.target.value as CatalogSort })}
        aria-label="Sort"
        className="rounded-lg border border-white/10 bg-[#101319] px-3 py-1.5 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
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
        className="rounded-lg border border-white/10 bg-[#101319] px-3 py-1.5 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
      >
        {GENRE_OPTIONS.map((g) => (
          <option key={g} value={g}>
            {g === 'ALL' ? 'All Genres' : g}
          </option>
        ))}
      </select>
      <select
        value={filters.country}
        onChange={(e) => onChange({ ...filters, country: e.target.value })}
        aria-label="Country"
        className="rounded-lg border border-white/10 bg-[#101319] px-3 py-1.5 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
      >
        {COUNTRY_OPTIONS.map((c) => (
          <option key={c} value={c}>
            {c === 'ALL' ? 'All Countries' : c}
          </option>
        ))}
      </select>
      <select
        value={filters.year}
        onChange={(e) => onChange({ ...filters, year: e.target.value })}
        aria-label="Year"
        className="rounded-lg border border-white/10 bg-[#101319] px-3 py-1.5 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
      >
        {YEAR_OPTIONS.map((y) => (
          <option key={y} value={y}>
            {y === 'ALL' ? 'All Years' : y}
          </option>
        ))}
      </select>
      <select
        value={filters.language}
        onChange={(e) => onChange({ ...filters, language: e.target.value })}
        aria-label="Language"
        className="rounded-lg border border-white/10 bg-[#101319] px-3 py-1.5 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
      >
        {LANGUAGE_OPTIONS.map((l) => (
          <option key={l} value={l}>
            {l === 'ALL' ? 'All Languages' : l}
          </option>
        ))}
      </select>
      {hasActiveFilter(filters) && (
        <button
          type="button"
          onClick={() => onChange(DEFAULT_FILTERS)}
          className="text-xs font-medium text-indigo-400 hover:text-indigo-300"
        >
          Reset
        </button>
      )}
    </div>
  );

  const renderContinueSection = () => {
    if (!user || activeContinueWatching.length === 0) return null;
    return (
      <section className="mb-10">
        <div className="mb-4 flex items-baseline justify-between">
          <h2 className="font-display text-base font-semibold tracking-tight text-white">
            Continue Watching
          </h2>
          <span className="font-mono text-[11px] tabular-nums text-zinc-500">
            {activeContinueWatching.length} synced
          </span>
        </div>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
          {activeContinueWatching.map((p) => {
            const pct = p.durationSec > 0 ? Math.round((p.positionSec / p.durationSec) * 100) : 0;
            const label =
              p.subjectType === 2
                ? `S${p.season} E${p.episode} · ${formatClockTime(p.positionSec)}`
                : formatClockTime(p.positionSec);
            const item: MovieBoxItem = {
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
            };
            return (
              <div key={p.subjectId} className="relative">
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
                  className="absolute right-2 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-lg bg-black/65 text-zinc-300 backdrop-blur-sm transition-colors hover:bg-black/90 hover:text-white"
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

  return (
    <div className="flex min-h-screen flex-col bg-[#08090B] text-[#F4F4F5]">
      {/* Minimal Sticky 3-Zone Header */}
      <header className="sticky top-0 z-40 border-b border-white/[0.07] bg-[#08090B]/90 backdrop-blur-md">
        <div className="mx-auto flex h-15 max-w-[1360px] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <button
            type="button"
            onClick={() => {
              setSearchQuery(null);
              handleTabChange('home');
            }}
            className="shrink-0 whitespace-nowrap font-display text-lg font-bold tracking-tight text-white hover:opacity-85"
          >
            MovieBox
          </button>

          <nav className="hidden items-center gap-6 md:flex">
            {(
              [
                { key: 'home', label: 'Home' },
                { key: 'movies', label: 'Movies' },
                { key: 'tv-series', label: 'TV Series' },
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
                    <span className="absolute inset-x-0 -bottom-[19px] h-[2px] bg-indigo-500" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Right: Google Account */}
          <div className="flex shrink-0 items-center gap-2">
            {!authReady ? (
              <div className="h-8 w-20" />
            ) : user ? (
              <button
                type="button"
                disabled={authBusy}
                onClick={() => void signOutUser()}
                className="inline-flex h-8 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border border-white/10 bg-[#101319] px-2.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/25 hover:text-white"
              >
                <span className="max-w-[110px] truncate">
                  {user.displayName?.split(' ')[0] || 'Account'}
                </span>
                <LogOut className="h-3.5 w-3.5 text-zinc-400" />
              </button>
            ) : (
              <button
                type="button"
                disabled={authBusy}
                onClick={() => void signInWithGoogle()}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-indigo-600 px-3 text-xs font-medium text-white transition-colors hover:bg-indigo-500 disabled:opacity-60"
              >
                <LogIn className="h-3.5 w-3.5" />
                Sign in
              </button>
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
          <MovieBoxPlayer
            initialItem={selectedItem.item}
            initialSeason={selectedItem.season}
            initialEpisode={selectedItem.episode}
            onBack={() => setSelectedItem(null)}
          />
        ) : activeTab === 'tester' ? (
          <ApiTester onOpenInPlayer={openItem} />
        ) : activeTab === 'movies' ? (
          <div className="mx-auto max-w-[1360px] px-4 pb-16 pt-8 sm:px-6 lg:px-8">
            <div className="mb-4 flex items-baseline justify-between">
              <h1 className="font-display text-2xl font-semibold tracking-tight text-white">
                Movies
              </h1>
              <span className="font-mono text-xs tabular-nums text-zinc-500">
                {moviesItems.length}
                {moviesTotal > moviesItems.length ? ` of ${moviesTotal.toLocaleString()}` : ''}
              </span>
            </div>

            {renderFilterBar(moviesFilters, (next) => {
              setMoviesFilters(next);
              void loadMovies(1, next, false);
            })}

            {moviesError && <p className="mb-4 text-sm text-amber-400">{moviesError}</p>}

            {moviesLoading && moviesItems.length === 0 ? (
              <div className="flex items-center justify-center py-24 text-zinc-400">
                <Loader2 className="mr-2 h-5 w-5 animate-spin text-indigo-400" />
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
                      onToggleSave={(i) => void toggleWatchlist(i)}
                    />
                  ))}
                </div>
                <div className="mt-10 flex justify-center">
                  <button
                    type="button"
                    disabled={moviesLoading}
                    onClick={() => void loadMovies(moviesPage + 1, moviesFilters, true)}
                    className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-[#11141B] px-5 py-2.5 text-xs font-medium text-zinc-100 hover:border-white/30 disabled:opacity-50"
                  >
                    {moviesLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Load More Movies
                  </button>
                </div>
              </>
            )}
          </div>
        ) : activeTab === 'tv-series' ? (
          <div className="mx-auto max-w-[1360px] px-4 pb-16 pt-8 sm:px-6 lg:px-8">
            <div className="mb-4 flex items-baseline justify-between">
              <h1 className="font-display text-2xl font-semibold tracking-tight text-white">
                TV Series
              </h1>
              <span className="font-mono text-xs tabular-nums text-zinc-500">
                {seriesItems.length}
                {seriesTotal > seriesItems.length ? ` of ${seriesTotal.toLocaleString()}` : ''}
              </span>
            </div>

            {renderFilterBar(seriesFilters, (next) => {
              setSeriesFilters(next);
              void loadSeries(1, next, false);
            })}

            {seriesError && <p className="mb-4 text-sm text-amber-400">{seriesError}</p>}

            {seriesLoading && seriesItems.length === 0 ? (
              <div className="flex items-center justify-center py-24 text-zinc-400">
                <Loader2 className="mr-2 h-5 w-5 animate-spin text-indigo-400" />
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
                      onToggleSave={(i) => void toggleWatchlist(i)}
                    />
                  ))}
                </div>
                <div className="mt-10 flex justify-center">
                  <button
                    type="button"
                    disabled={seriesLoading}
                    onClick={() => void loadSeries(seriesPage + 1, seriesFilters, true)}
                    className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-[#11141B] px-5 py-2.5 text-xs font-medium text-zinc-100 hover:border-white/30 disabled:opacity-50"
                  >
                    {seriesLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Load More TV Series
                  </button>
                </div>
              </>
            )}
          </div>
        ) : activeTab === 'mylist' ? (
          <div className="mx-auto max-w-[1360px] px-4 pb-16 pt-8 sm:px-6 lg:px-8">
            <h1 className="mb-6 font-display text-2xl font-semibold tracking-tight text-white">
              My List
            </h1>
            {!user ? (
              <div className="mx-auto max-w-md rounded-xl border border-white/10 bg-[#0F1116] p-8 text-center">
                <Bookmark className="mx-auto h-7 w-7 text-indigo-400" />
                <h2 className="mt-3 font-display text-lg font-semibold text-white">
                  Sync across devices
                </h2>
                <p className="mt-2 text-sm text-zinc-400">
                  Sign in with Google to keep your saved movies, TV series, and exact resume
                  timestamps synced everywhere.
                </p>
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={() => void signInWithGoogle()}
                  className="mt-5 inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-indigo-500 disabled:opacity-60"
                >
                  <LogIn className="h-4 w-4" />
                  Continue with Google
                </button>
              </div>
            ) : (
              <>
                {renderContinueSection()}
                <section>
                  <div className="mb-4 flex items-baseline justify-between">
                    <h2 className="font-display text-base font-semibold tracking-tight text-white">
                      Saved Titles
                    </h2>
                    <span className="font-mono text-[11px] tabular-nums text-zinc-500">
                      {watchlist.length} saved
                    </span>
                  </div>
                  {watchlist.length === 0 ? (
                    <p className="py-12 text-center text-sm text-zinc-500">
                      Nothing saved yet. Click the bookmark icon on any poster or inside the player.
                    </p>
                  ) : (
                    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                      {watchlist.map((w) => {
                        const item: MovieBoxItem = {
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
                            onToggleSave={(i) => void toggleWatchlist(i)}
                          />
                        );
                      })}
                    </div>
                  )}
                </section>
              </>
            )}
          </div>
        ) : (
          <HomeDashboard
            heroItems={heroItems}
            trendingMovies={trendingMovies}
            latestMovies={latestMovies}
            extraSections={homeData?.sections ?? []}
            loading={homeLoading}
            trendingLoading={trendingLoading}
            latestLoading={latestLoading}
            error={homeError}
            onRetry={() => void loadHomeDashboard()}
            onPlay={(item) => openItem(item)}
            watchlistIds={watchlistIds}
            onToggleSave={(item) => void toggleWatchlist(item)}
            onBrowseTrending={() => {
              const next: Required<CatalogFilters> = { ...DEFAULT_FILTERS, sort: 'HOTTEST' };
              setMoviesFilters(next);
              setMoviesItems([]);
              handleTabChange('movies');
              void loadMovies(1, next, false);
            }}
            onBrowseLatest={() => {
              const next: Required<CatalogFilters> = { ...DEFAULT_FILTERS, sort: 'LATEST' };
              setMoviesFilters(next);
              setMoviesItems([]);
              handleTabChange('movies');
              void loadMovies(1, next, false);
            }}
            continueSection={renderContinueSection()}
            searchInput={searchInput}
            onSearchInputChange={setSearchInput}
            suggestions={suggestions}
            showSuggestions={showSuggestions}
            onShowSuggestionsChange={setShowSuggestions}
            onExecuteSearch={(raw) => void executeSearch(raw)}
            searchQuery={searchQuery}
            searchResults={searchResults}
            searchLoading={searchLoading}
            searchError={searchError}
            onClearSearch={() => {
              setSearchQuery(null);
              setSearchInput('');
              setSuggestions([]);
            }}
            searchBoxRef={searchBoxRef}
          />
        )}
      </main>

      {/* Subtle Minimal Footer with tucked-away API Tester */}
      <footer className="border-t border-white/[0.06] py-5">
        <div className="mx-auto flex max-w-[1360px] flex-wrap items-center justify-between gap-3 px-4 text-xs text-zinc-500 sm:px-6 lg:px-8">
          <span>MovieBox</span>
          <button
            type="button"
            onClick={() => handleTabChange(activeTab === 'tester' ? 'home' : 'tester')}
            className="text-zinc-500 transition-colors hover:text-zinc-200"
          >
            {activeTab === 'tester' ? 'Back to Home' : 'API Inspector'}
          </button>
        </div>
      </footer>
    </div>
  );
}

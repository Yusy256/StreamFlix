import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Loader2,
  Play,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import type {
  CatalogSort,
  MovieBoxHomeResponse,
  MovieBoxItem,
  MovieBoxSuggestion,
} from './types/media';
import {
  getMovieBoxCatalog,
  getMovieBoxHome,
  getMovieBoxSuggestions,
  isNumericSubjectId,
  isSafeHttpsUrl,
  searchMovieBox,
} from './services/moviebox';
import { PosterCard } from './components/PosterCard';
import { MovieBoxPlayer } from './components/MovieBoxPlayer';
import { ApiTester } from './components/ApiTester';

type TabKey = 'home' | 'movies' | 'tv-series' | 'tester';

const SORT_OPTIONS: Array<{ value: CatalogSort; label: string }> = [
  { value: 'RECOMMEND', label: 'Recommended' },
  { value: 'HOTTEST', label: 'Most Popular' },
  { value: 'LATEST', label: 'Latest' },
  { value: 'RATING', label: 'Top Rated' },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<TabKey>('home');
  const [selectedItem, setSelectedItem] = useState<{
    item: MovieBoxItem;
    season?: number;
    episode?: number;
  } | null>(null);

  // Home state
  const [homeData, setHomeData] = useState<MovieBoxHomeResponse | null>(null);
  const [homeLoading, setHomeLoading] = useState(true);
  const [homeError, setHomeError] = useState<string | null>(null);
  const [heroIdx, setHeroIdx] = useState(0);

  // Movies & TV Series catalog state
  const [moviesItems, setMoviesItems] = useState<MovieBoxItem[]>([]);
  const [moviesPage, setMoviesPage] = useState(1);
  const [moviesTotal, setMoviesTotal] = useState(0);
  const [moviesSort, setMoviesSort] = useState<CatalogSort>('RECOMMEND');
  const [moviesLoading, setMoviesLoading] = useState(false);
  const [moviesError, setMoviesError] = useState<string | null>(null);

  const [seriesItems, setSeriesItems] = useState<MovieBoxItem[]>([]);
  const [seriesPage, setSeriesPage] = useState(1);
  const [seriesTotal, setSeriesTotal] = useState(0);
  const [seriesSort, setSeriesSort] = useState<CatalogSort>('RECOMMEND');
  const [seriesLoading, setSeriesLoading] = useState(false);
  const [seriesError, setSeriesError] = useState<string | null>(null);

  // Search & autocomplete state
  const [searchInput, setSearchInput] = useState('');
  const [suggestions, setSuggestions] = useState<MovieBoxSuggestion[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [searchQuery, setSearchQuery] = useState<string | null>(null);
  const [searchResults, setSearchResults] = useState<MovieBoxItem[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const searchBoxRef = useRef<HTMLDivElement | null>(null);

  // Clear legacy storage keys once if present
  useEffect(() => {
    try {
      for (let i = localStorage.length - 1; i >= 0; i -= 1) {
        const key = localStorage.key(i);
        if (key && key.startsWith('yocinema_')) {
          localStorage.removeItem(key);
        }
      }
      if (typeof indexedDB !== 'undefined' && typeof indexedDB.deleteDatabase === 'function') {
        indexedDB.deleteDatabase('yocinema_axis_db');
        indexedDB.deleteDatabase('yocinema_catalog_db');
      }
    } catch {
      // Ignore storage access errors
    }
  }, []);

  // Load Home feed
  const loadHome = useCallback(async () => {
    setHomeLoading(true);
    setHomeError(null);
    try {
      const data = await getMovieBoxHome();
      setHomeData(data);
      setHeroIdx(0);
    } catch (err) {
      setHomeError(err instanceof Error ? err.message : 'Failed to load MovieBox home feed.');
    } finally {
      setHomeLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHome();
  }, [loadHome]);

  // Load Movies catalog
  const loadMovies = useCallback(async (page: number, sort: CatalogSort, append: boolean) => {
    setMoviesLoading(true);
    setMoviesError(null);
    try {
      const data = await getMovieBoxCatalog('movies', page, sort, 24);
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
  }, []);

  // Load TV Series catalog
  const loadSeries = useCallback(async (page: number, sort: CatalogSort, append: boolean) => {
    setSeriesLoading(true);
    setSeriesError(null);
    try {
      const data = await getMovieBoxCatalog('tv-series', page, sort, 24);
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
  }, []);

  useEffect(() => {
    if (activeTab === 'movies' && moviesItems.length === 0 && !moviesLoading) {
      void loadMovies(1, moviesSort, false);
    }
  }, [activeTab, moviesItems.length, moviesLoading, moviesSort, loadMovies]);

  useEffect(() => {
    if (activeTab === 'tv-series' && seriesItems.length === 0 && !seriesLoading) {
      void loadSeries(1, seriesSort, false);
    }
  }, [activeTab, seriesItems.length, seriesLoading, seriesSort, loadSeries]);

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
          if (!controller.signal.aborted) {
            setSuggestions(list.slice(0, 7));
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) setSuggestions([]);
        });
    }, 240);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [searchInput]);

  // Close suggestions dropdown on outside click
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

    // Direct numeric subject_id jump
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

  const openItem = useCallback((item: MovieBoxItem, season?: number, episode?: number) => {
    setShowSuggestions(false);
    setSelectedItem({ item, season, episode });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const handleTabChange = (tab: TabKey) => {
    setActiveTab(tab);
    setSelectedItem(null);
    setSearchQuery(null);
    setShowSuggestions(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleRefresh = () => {
    if (activeTab === 'home') {
      void loadHome();
    } else if (activeTab === 'movies') {
      void loadMovies(1, moviesSort, false);
    } else if (activeTab === 'tv-series') {
      void loadSeries(1, seriesSort, false);
    } else if (searchQuery) {
      void executeSearch(searchQuery);
    }
  };

  const banners = useMemo(() => homeData?.banners ?? [], [homeData]);
  const activeBanner = banners[heroIdx] ?? null;
  const activeBannerCover = isSafeHttpsUrl(activeBanner?.banner_image || activeBanner?.cover);

  return (
    <div className="min-h-screen bg-[#08090B] text-[#F4F4F5]">
      {/* Sticky 3-Zone Header */}
      <header className="sticky top-0 z-40 border-b border-white/[0.07] bg-[#08090B]/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1360px] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          {/* Left: Wordmark */}
          <button
            type="button"
            onClick={() => handleTabChange('home')}
            className="shrink-0 whitespace-nowrap font-display text-lg font-bold tracking-tight text-white transition-opacity hover:opacity-85"
          >
            MovieBox
          </button>

          {/* Center: Navigation */}
          <nav className="hidden items-center gap-6 md:flex">
            {(
              [
                { key: 'home', label: 'Home' },
                { key: 'movies', label: 'Movies' },
                { key: 'tv-series', label: 'TV Series' },
                { key: 'tester', label: 'API Tester' },
              ] as Array<{ key: TabKey; label: string }>
            ).map((nav) => {
              const active = !selectedItem && !searchQuery && activeTab === nav.key;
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
                    <span className="absolute inset-x-0 -bottom-[21px] h-[2px] bg-indigo-500" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Right: Search + Refresh */}
          <div className="flex flex-1 items-center justify-end gap-2.5 md:flex-initial">
            <div ref={searchBoxRef} className="relative w-full max-w-[260px]">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void executeSearch(searchInput);
                }}
                className="flex items-center rounded-lg border border-white/10 bg-[#101319] px-2.5 focus-within:border-indigo-500"
              >
                <Search className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                <input
                  type="text"
                  value={searchInput}
                  onFocus={() => setShowSuggestions(true)}
                  onChange={(e) => {
                    setSearchInput(e.target.value);
                    setShowSuggestions(true);
                  }}
                  placeholder="Search or paste ID..."
                  className="w-full bg-transparent px-2 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none"
                />
                {searchInput && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchInput('');
                      setSuggestions([]);
                      setSearchQuery(null);
                    }}
                    className="text-zinc-500 hover:text-zinc-200"
                    aria-label="Clear search"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </form>

              {showSuggestions && suggestions.length > 0 && (
                <div className="absolute right-0 top-full z-50 mt-1.5 w-72 overflow-hidden rounded-xl border border-white/10 bg-[#11141B] shadow-2xl">
                  {suggestions.map((sug, i) => (
                    <button
                      key={`${sug.title}-${sug.subject_id}-${i}`}
                      type="button"
                      onClick={() => {
                        setSearchInput(sug.title);
                        if (sug.subject_id && isNumericSubjectId(sug.subject_id)) {
                          openItem({
                            subject_id: sug.subject_id,
                            title: sug.title,
                            type: sug.type === 'Series' ? 'Series' : 'Movie',
                            subject_type: sug.type === 'Series' ? 2 : 1,
                            release_date: null,
                            year: null,
                            imdb_rating: null,
                            genre: null,
                            country: null,
                            cover: null,
                            detail_path: sug.slug,
                            language: null,
                            duration: null,
                          });
                        } else {
                          void executeSearch(sug.title);
                        }
                      }}
                      className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs text-zinc-200 transition-colors hover:bg-white/[0.06]"
                    >
                      <span className="truncate">{sug.title}</span>
                      {sug.type && (
                        <span className="shrink-0 font-mono text-[10px] text-zinc-500">
                          {sug.type}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={handleRefresh}
              className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/10 bg-[#101319] px-2.5 text-xs font-medium text-zinc-300 transition-colors hover:border-white/25 hover:text-white"
              aria-label="Refresh feed"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Refresh</span>
            </button>
          </div>
        </div>

        {/* Mobile Nav Row */}
        <div className="flex items-center gap-5 overflow-x-auto border-t border-white/[0.05] px-4 py-2 md:hidden">
          {(
            [
              { key: 'home', label: 'Home' },
              { key: 'movies', label: 'Movies' },
              { key: 'tv-series', label: 'TV Series' },
              { key: 'tester', label: 'API Tester' },
            ] as Array<{ key: TabKey; label: string }>
          ).map((nav) => {
            const active = !selectedItem && !searchQuery && activeTab === nav.key;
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

      {/* Main Content */}
      <main>
        {selectedItem ? (
          <MovieBoxPlayer
            initialItem={selectedItem.item}
            initialSeason={selectedItem.season}
            initialEpisode={selectedItem.episode}
            onBack={() => setSelectedItem(null)}
          />
        ) : searchQuery ? (
          <div className="mx-auto max-w-[1360px] px-4 pb-16 pt-8 sm:px-6 lg:px-8">
            <div className="mb-6 flex items-center justify-between gap-4 border-b border-white/10 pb-4">
              <div>
                <h1 className="font-display text-xl font-semibold text-white">
                  Search: {searchQuery}
                </h1>
                {!searchLoading && (
                  <p className="mt-1 font-mono text-xs text-zinc-500">
                    {searchResults.length} results
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery(null);
                  setSearchInput('');
                }}
                className="text-xs font-medium text-zinc-400 hover:text-white"
              >
                Clear Search
              </button>
            </div>

            {searchLoading ? (
              <div className="flex items-center justify-center py-24 text-zinc-400">
                <Loader2 className="mr-2 h-5 w-5 animate-spin text-indigo-400" />
                Searching MovieBox...
              </div>
            ) : searchError ? (
              <p className="py-12 text-center text-sm text-amber-400">{searchError}</p>
            ) : searchResults.length === 0 ? (
              <p className="py-16 text-center text-sm text-zinc-500">
                No movies or TV series found for &ldquo;{searchQuery}&rdquo;.
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                {searchResults.map((item) => (
                  <PosterCard key={item.subject_id} item={item} onSelect={(i) => openItem(i)} />
                ))}
              </div>
            )}
          </div>
        ) : activeTab === 'tester' ? (
          <ApiTester onOpenInPlayer={openItem} />
        ) : activeTab === 'movies' ? (
          <div className="mx-auto max-w-[1360px] px-4 pb-16 pt-8 sm:px-6 lg:px-8">
            <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-4">
              <div>
                <h1 className="font-display text-2xl font-semibold tracking-tight text-white">
                  Movies
                </h1>
                <p className="mt-1 font-mono text-xs tabular-nums text-zinc-500">
                  {moviesItems.length}
                  {moviesTotal > moviesItems.length ? ` of ${moviesTotal.toLocaleString()}` : ''}{' '}
                  titles
                </p>
              </div>
              <label className="flex items-center gap-2 text-xs text-zinc-400">
                <span>Sort</span>
                <select
                  value={moviesSort}
                  onChange={(e) => {
                    const next = e.target.value as CatalogSort;
                    setMoviesSort(next);
                    void loadMovies(1, next, false);
                  }}
                  className="rounded-lg border border-white/10 bg-[#101319] px-3 py-1.5 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
                >
                  {SORT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {moviesError && (
              <p className="mb-4 text-sm text-amber-400">{moviesError}</p>
            )}

            {moviesLoading && moviesItems.length === 0 ? (
              <div className="flex items-center justify-center py-24 text-zinc-400">
                <Loader2 className="mr-2 h-5 w-5 animate-spin text-indigo-400" />
                Loading movies...
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                  {moviesItems.map((item) => (
                    <PosterCard key={item.subject_id} item={item} onSelect={(i) => openItem(i)} />
                  ))}
                </div>
                {moviesItems.length > 0 && (
                  <div className="mt-10 flex justify-center">
                    <button
                      type="button"
                      disabled={moviesLoading}
                      onClick={() => void loadMovies(moviesPage + 1, moviesSort, true)}
                      className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-[#11141B] px-5 py-2.5 text-xs font-medium text-zinc-100 transition-colors hover:border-white/30 hover:bg-[#191D26] disabled:opacity-50"
                    >
                      {moviesLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      Load More Movies
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        ) : activeTab === 'tv-series' ? (
          <div className="mx-auto max-w-[1360px] px-4 pb-16 pt-8 sm:px-6 lg:px-8">
            <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-4">
              <div>
                <h1 className="font-display text-2xl font-semibold tracking-tight text-white">
                  TV Series
                </h1>
                <p className="mt-1 font-mono text-xs tabular-nums text-zinc-500">
                  {seriesItems.length}
                  {seriesTotal > seriesItems.length ? ` of ${seriesTotal.toLocaleString()}` : ''}{' '}
                  titles
                </p>
              </div>
              <label className="flex items-center gap-2 text-xs text-zinc-400">
                <span>Sort</span>
                <select
                  value={seriesSort}
                  onChange={(e) => {
                    const next = e.target.value as CatalogSort;
                    setSeriesSort(next);
                    void loadSeries(1, next, false);
                  }}
                  className="rounded-lg border border-white/10 bg-[#101319] px-3 py-1.5 text-xs text-zinc-100 focus:border-indigo-500 focus:outline-none"
                >
                  {SORT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {seriesError && (
              <p className="mb-4 text-sm text-amber-400">{seriesError}</p>
            )}

            {seriesLoading && seriesItems.length === 0 ? (
              <div className="flex items-center justify-center py-24 text-zinc-400">
                <Loader2 className="mr-2 h-5 w-5 animate-spin text-indigo-400" />
                Loading TV series...
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                  {seriesItems.map((item) => (
                    <PosterCard key={item.subject_id} item={item} onSelect={(i) => openItem(i)} />
                  ))}
                </div>
                {seriesItems.length > 0 && (
                  <div className="mt-10 flex justify-center">
                    <button
                      type="button"
                      disabled={seriesLoading}
                      onClick={() => void loadSeries(seriesPage + 1, seriesSort, true)}
                      className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-[#11141B] px-5 py-2.5 text-xs font-medium text-zinc-100 transition-colors hover:border-white/30 hover:bg-[#191D26] disabled:opacity-50"
                    >
                      {seriesLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      Load More TV Series
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        ) : (
          /* Home Feed */
          <div className="pb-16">
            {homeLoading ? (
              <div className="flex items-center justify-center py-36 text-zinc-400">
                <Loader2 className="mr-2 h-5 w-5 animate-spin text-indigo-400" />
                Loading MovieBox catalog...
              </div>
            ) : homeError ? (
              <div className="mx-auto max-w-md px-6 py-28 text-center">
                <p className="text-sm text-amber-400">{homeError}</p>
                <button
                  type="button"
                  onClick={() => void loadHome()}
                  className="mt-4 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white hover:bg-indigo-500"
                >
                  Retry
                </button>
              </div>
            ) : (
              <>
                {/* Featured Hero Stage */}
                {activeBanner && (
                  <section className="relative w-full overflow-hidden border-b border-white/[0.06] bg-[#0B0D12]">
                    {activeBannerCover && (
                      <img
                        src={activeBannerCover}
                        alt=""
                        referrerPolicy="no-referrer"
                        className="absolute inset-0 h-full w-full object-cover object-center opacity-45"
                      />
                    )}
                    <div className="absolute inset-0 bg-gradient-to-r from-[#08090B] via-[#08090B]/80 to-[#08090B]/30" />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#08090B] via-transparent to-[#08090B]/30" />

                    <div className="relative mx-auto flex min-h-[360px] max-w-[1360px] flex-col justify-end px-4 py-12 sm:min-h-[420px] sm:px-6 lg:px-8">
                      <div className="max-w-xl">
                        <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-zinc-400">
                          {[
                            activeBanner.type,
                            activeBanner.year,
                            activeBanner.imdb_rating && activeBanner.imdb_rating !== '0'
                              ? `IMDb ${activeBanner.imdb_rating}`
                              : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                        <h1 className="mt-2 font-display text-3xl font-bold tracking-tight text-white sm:text-5xl">
                          {activeBanner.title}
                        </h1>
                        {activeBanner.genre && (
                          <p className="mt-2.5 text-sm text-zinc-300">{activeBanner.genre}</p>
                        )}
                        <div className="mt-6 flex flex-wrap items-center gap-3">
                          <button
                            type="button"
                            onClick={() => openItem(activeBanner)}
                            className="inline-flex items-center gap-2 rounded-lg bg-white px-5 py-2.5 text-sm font-semibold text-[#08090B] transition-colors hover:bg-zinc-200"
                          >
                            <Play className="h-4 w-4 fill-current" />
                            Watch Now
                          </button>
                          <button
                            type="button"
                            onClick={() => handleTabChange('tester')}
                            className="rounded-lg border border-white/15 bg-black/40 px-4 py-2.5 text-sm font-medium text-zinc-100 backdrop-blur-sm transition-colors hover:border-white/30"
                          >
                            Open API Tester
                          </button>
                        </div>
                      </div>

                      {banners.length > 1 && (
                        <div className="mt-8 flex items-center justify-between">
                          <div className="flex items-center gap-1.5">
                            {banners.map((b, idx) => (
                              <button
                                key={`${b.subject_id}-${idx}`}
                                type="button"
                                onClick={() => setHeroIdx(idx)}
                                aria-label={`Show banner ${idx + 1}`}
                                className={`h-1 rounded-full transition-all ${
                                  idx === heroIdx ? 'w-7 bg-white' : 'w-2 bg-white/30 hover:bg-white/50'
                                }`}
                              />
                            ))}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setHeroIdx((i) => (i - 1 + banners.length) % banners.length)
                              }
                              aria-label="Previous featured title"
                              className="rounded-lg border border-white/15 bg-black/40 p-1.5 text-zinc-200 hover:border-white/30"
                            >
                              <ChevronLeft className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setHeroIdx((i) => (i + 1) % banners.length)}
                              aria-label="Next featured title"
                              className="rounded-lg border border-white/15 bg-black/40 p-1.5 text-zinc-200 hover:border-white/30"
                            >
                              <ChevronRight className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </section>
                )}

                {/* Curated Shelves */}
                <div className="mx-auto max-w-[1360px] space-y-12 px-4 pt-10 sm:px-6 lg:px-8">
                  {(homeData?.sections ?? []).map((section, sectionIdx) => (
                    <section key={`${section.title}-${sectionIdx}`}>
                      <div className="mb-4 flex items-baseline justify-between">
                        <h2 className="font-display text-lg font-semibold tracking-tight text-white">
                          {section.title}
                        </h2>
                        <span className="font-mono text-[11px] tabular-nums text-zinc-500">
                          {section.items.length} titles
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                        {section.items.slice(0, 12).map((item, itemIdx) => (
                          <PosterCard
                            key={`${section.title}-${sectionIdx}-${item.subject_id}-${itemIdx}`}
                            item={item}
                            onSelect={(i) => openItem(i)}
                          />
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </main>
    </div>
  );
}

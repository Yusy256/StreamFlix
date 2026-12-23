import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Pause,
  Play,
  RotateCw,
  Search,
  X,
} from 'lucide-react';
import type { MediaItem, MediaSuggestion } from '../types/media';
import { isSafeHttpsUrl } from '../services/catalog';
import {
  getOriginalBrowse,
  getOriginalFilters,
  getOriginalSuggestions,
  getOriginalTrending,
  searchOriginal,
  type OriginalSortOption,
  type OriginalTypeFilter,
} from '../services/original';
import { PosterCard } from './PosterCard';

type OriginalViewMode = 'dashboard' | OriginalTypeFilter;

interface OriginalTabProps {
  onSelect: (item: MediaItem) => void;
  watchlistIds: Set<string>;
  watchedIds: Set<string>;
  onToggleSave: (item: MediaItem) => void;
  autoScrollEnabled?: boolean;
  continueSection?: React.ReactNode;
  recentlyWatchedSection?: React.ReactNode;
}

const VIEW_TABS: Array<{ key: OriginalViewMode; label: string }> = [
  { key: 'dashboard', label: 'Dashboard' },
  { key: 'movie', label: 'Movies' },
  { key: 'tv', label: 'TV Series' },
  { key: 'animation', label: 'Anime' },
  { key: 'all', label: 'All' },
];

const SORT_LABELS: Record<string, string> = {
  Hottest: 'Popular',
  Latest: 'Latest',
  ForYou: 'For You',
  Rating: 'Top Rated',
};

const AUTO_SCROLL_INTERVAL_MS = 6000;

export const OriginalTab: React.FC<OriginalTabProps> = ({
  onSelect,
  watchlistIds,
  watchedIds,
  onToggleSave,
  autoScrollEnabled = true,
  continueSection,
  recentlyWatchedSection,
}) => {
  const [viewMode, setViewMode] = useState<OriginalViewMode>('dashboard');

  // Dashboard shelves state
  const [dashLoading, setDashLoading] = useState(true);
  const [dashError, setDashError] = useState<string | null>(null);
  const [trendingItems, setTrendingItems] = useState<MediaItem[]>([]);
  const [popularMovies, setPopularMovies] = useState<MediaItem[]>([]);
  const [popularSeries, setPopularSeries] = useState<MediaItem[]>([]);
  const [animeItems, setAnimeItems] = useState<MediaItem[]>([]);
  const [topRatedMovies, setTopRatedMovies] = useState<MediaItem[]>([]);
  const dashLoadedRef = useRef(false);

  // Hero carousel state
  const [activeSlide, setActiveSlide] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [failedHeroIds, setFailedHeroIds] = useState<Set<string>>(() => new Set());
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  // Browse catalog state
  const [sort, setSort] = useState<OriginalSortOption>('Hottest');
  const [genre, setGenre] = useState<string>('ALL');
  const [country, setCountry] = useState<string>('ALL');
  const [year, setYear] = useState<string>('ALL');

  const [genreOptions, setGenreOptions] = useState<string[]>([]);
  const [countryOptions, setCountryOptions] = useState<string[]>([]);
  const [yearOptions, setYearOptions] = useState<string[]>([]);
  const [sortOptions, setSortOptions] = useState<OriginalSortOption[]>([
    'Hottest',
    'Latest',
    'ForYou',
    'Rating',
  ]);

  const [items, setItems] = useState<MediaItem[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Search state
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState<string | null>(null);
  const [searchResults, setSearchResults] = useState<MediaItem[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<MediaSuggestion[]>([]);
  const [showSuggest, setShowSuggest] = useState(false);
  const searchWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setPrefersReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Load filter options once
  useEffect(() => {
    const controller = new AbortController();
    getOriginalFilters(controller.signal)
      .then((data) => {
        setGenreOptions(data.genres || []);
        setCountryOptions(data.countries || []);
        setYearOptions(data.years || []);
        const validSorts = (data.sortOptions || []).filter((s): s is OriginalSortOption =>
          ['Hottest', 'Latest', 'ForYou', 'Rating'].includes(s)
        );
        if (validSorts.length > 0) setSortOptions(validSorts);
      })
      .catch(() => {
        // Keep defaults quietly if filters fail
      });
    return () => controller.abort();
  }, []);

  const loadDashboard = useCallback(async () => {
    setDashLoading(true);
    setDashError(null);
    try {
      const [trendingRes, moviesRes, tvRes, animeRes, ratedRes] = await Promise.allSettled([
        getOriginalTrending(18),
        getOriginalBrowse({ type: 'movie', sort: 'Hottest', page: 1, limit: 16 }),
        getOriginalBrowse({ type: 'tv', sort: 'ForYou', page: 1, limit: 16 }),
        getOriginalBrowse({ type: 'animation', sort: 'Hottest', page: 1, limit: 16 }),
        getOriginalBrowse({ type: 'movie', sort: 'Rating', page: 1, limit: 16 }),
      ]);

      let succeeded = 0;
      let firstErr: string | null = null;

      if (trendingRes.status === 'fulfilled') {
        setTrendingItems(trendingRes.value.items);
        succeeded += 1;
      } else {
        firstErr = firstErr || (trendingRes.reason instanceof Error ? trendingRes.reason.message : 'Unable to load trending titles.');
      }

      if (moviesRes.status === 'fulfilled') {
        setPopularMovies(moviesRes.value.items);
        succeeded += 1;
      } else {
        firstErr = firstErr || (moviesRes.reason instanceof Error ? moviesRes.reason.message : 'Unable to load movies.');
      }

      if (tvRes.status === 'fulfilled') {
        setPopularSeries(tvRes.value.items);
        succeeded += 1;
      } else {
        firstErr = firstErr || (tvRes.reason instanceof Error ? tvRes.reason.message : 'Unable to load TV series.');
      }

      if (animeRes.status === 'fulfilled') {
        setAnimeItems(animeRes.value.items);
        succeeded += 1;
      } else {
        firstErr = firstErr || (animeRes.reason instanceof Error ? animeRes.reason.message : 'Unable to load anime.');
      }

      if (ratedRes.status === 'fulfilled') {
        setTopRatedMovies(ratedRes.value.items);
        succeeded += 1;
      } else {
        firstErr = firstErr || (ratedRes.reason instanceof Error ? ratedRes.reason.message : 'Unable to load top rated movies.');
      }

      if (succeeded === 0 && firstErr) {
        setDashError(firstErr);
      } else {
        dashLoadedRef.current = true;
      }
    } finally {
      setDashLoading(false);
    }
  }, []);

  useEffect(() => {
    if (viewMode === 'dashboard' && !dashLoadedRef.current) {
      void loadDashboard();
    }
  }, [viewMode, loadDashboard]);

  // Hero slides from trending (falling back to popular movies)
  const slides = useMemo(() => {
    const out: MediaItem[] = [];
    const seen = new Set<string>();
    for (const item of [...trendingItems, ...popularMovies]) {
      const id = item.detail_path || item.subject_id;
      if (!id || !item.cover || seen.has(id)) continue;
      seen.add(id);
      out.push(item);
      if (out.length >= 6) break;
    }
    return out;
  }, [trendingItems, popularMovies]);

  useEffect(() => {
    if (activeSlide >= slides.length && slides.length > 0) {
      setActiveSlide(0);
    }
  }, [activeSlide, slides.length]);

  const effectivePaused = !autoScrollEnabled || isPaused || isHovered || prefersReducedMotion;

  useEffect(() => {
    if (viewMode !== 'dashboard' || searchQuery || slides.length <= 1 || effectivePaused) return;
    const timer = window.setInterval(() => {
      setActiveSlide((prev) => (prev + 1) % slides.length);
    }, AUTO_SCROLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [viewMode, searchQuery, slides.length, effectivePaused]);

  const loadBrowse = useCallback(
    async (targetType: OriginalTypeFilter, nextPage: number, append: boolean) => {
      setLoading(true);
      setError(null);
      try {
        const res = await getOriginalBrowse({
          type: targetType,
          sort,
          genre,
          country,
          year,
          page: nextPage,
          limit: 24,
        });
        setPage(res.page);
        setHasMore(res.hasMore);
        setItems((prev) => {
          if (!append) return res.items;
          const seen = new Set(prev.map((x) => x.detail_path || x.subject_id));
          return [...prev, ...res.items.filter((x) => !seen.has(x.detail_path || x.subject_id))];
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load non-translated catalog.');
        if (!append) setItems([]);
      } finally {
        setLoading(false);
      }
    },
    [sort, genre, country, year]
  );

  useEffect(() => {
    if (viewMode !== 'dashboard' && !searchQuery) {
      void loadBrowse(viewMode, 1, false);
    }
  }, [viewMode, loadBrowse, searchQuery]);

  // Debounced autocomplete suggestions
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed.length < 2) {
      setSuggestions([]);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      getOriginalSuggestions(trimmed, controller.signal)
        .then((list) => setSuggestions(list))
        .catch(() => setSuggestions([]));
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [searchInput]);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target as Node)) {
        setShowSuggest(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, []);

  const executeSearch = useCallback(
    async (raw: string) => {
      const trimmed = raw.trim();
      if (!trimmed) return;
      setShowSuggest(false);
      setSearchInput(trimmed);
      setSearchQuery(trimmed);
      setSearchLoading(true);
      setSearchError(null);
      try {
        const res = await searchOriginal(trimmed, 30, country !== 'ALL' ? country : undefined);
        setSearchResults(res.results);
      } catch (err) {
        setSearchError(err instanceof Error ? err.message : 'Search failed.');
        setSearchResults([]);
      } finally {
        setSearchLoading(false);
      }
    },
    [country]
  );

  const openBrowseView = useCallback((nextType: OriginalTypeFilter, nextSort: OriginalSortOption = 'Hottest') => {
    setSearchQuery(null);
    setSearchResults([]);
    setSort(nextSort);
    setGenre('ALL');
    setCountry('ALL');
    setYear('ALL');
    setViewMode(nextType);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const hasFilters = sort !== 'Hottest' || genre !== 'ALL' || country !== 'ALL' || year !== 'ALL';
  const currentHero = slides[activeSlide] || null;

  const renderSkeletonGrid = (count = 12) => (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="animate-pulse">
          <div className="aspect-[3/4] w-full rounded-xl bg-[#0D0F14]" />
          <div className="mt-2.5 h-3.5 w-3/4 rounded bg-[#0D0F14]" />
          <div className="mt-1.5 h-3 w-1/2 rounded bg-[#0D0F14]" />
        </div>
      ))}
    </div>
  );

  const renderHeroSection = () => {
    if (dashLoading && slides.length === 0) {
      return (
        <section className="relative h-[380px] w-full animate-pulse overflow-hidden bg-[#0D0F14] sm:h-[440px] lg:h-[500px]">
          <div className="flex h-full flex-col justify-end p-6 sm:p-10">
            <div className="h-3 w-32 rounded bg-white/10" />
            <div className="mt-3 h-10 w-2/3 max-w-md rounded bg-white/10" />
            <div className="mt-3 h-4 w-56 rounded bg-white/10" />
            <div className="mt-6 flex gap-3">
              <div className="h-10 w-32 rounded-lg bg-white/10" />
              <div className="h-10 w-28 rounded-lg bg-white/10" />
            </div>
          </div>
        </section>
      );
    }

    if (!currentHero) return null;

    const metaParts: string[] = [];
    if (currentHero.type === 'Series') metaParts.push('TV Series');
    else if (currentHero.type === 'Movie') metaParts.push('Movie');
    if (currentHero.year) metaParts.push(currentHero.year);
    if (currentHero.imdb_rating && currentHero.imdb_rating !== '0') {
      metaParts.push(`IMDb ${currentHero.imdb_rating}`);
    }
    if (currentHero.genre) {
      const genres = currentHero.genre
        .split(',')
        .map((g) => g.trim())
        .filter(Boolean)
        .slice(0, 3)
        .join(', ');
      if (genres) metaParts.push(genres);
    }
    if (currentHero.country) metaParts.push(currentHero.country);

    const isSaved = watchlistIds.has(currentHero.subject_id);

    return (
      <section
        aria-label="Featured non-translated titles"
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        onFocus={() => setIsHovered(true)}
        onBlur={() => setIsHovered(false)}
        className="group relative h-[420px] w-full overflow-hidden bg-[#060709] sm:h-[460px] lg:h-[520px]"
      >
        {/* Cross-fading Ambient Backdrop + Full-Height Right Poster */}
        {slides.map((slide, idx) => {
          const isActive = idx === activeSlide;
          const coverUrl = isSafeHttpsUrl(slide.cover);
          const slideKey = slide.detail_path || slide.subject_id;
          const hasCover = Boolean(coverUrl) && !failedHeroIds.has(slideKey);

          return (
            <div
              key={`orig-hero-${slideKey}`}
              aria-hidden={!isActive}
              className={`absolute inset-0 transition-opacity duration-700 ease-out ${
                isActive ? 'z-0 opacity-100' : 'pointer-events-none z-0 opacity-0'
              }`}
            >
              {hasCover ? (
                <div className="relative h-full w-full overflow-hidden bg-[#060709]">
                  {/* Soft ambient color fill across the wide banner */}
                  <img
                    src={coverUrl!}
                    alt=""
                    aria-hidden="true"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    className="h-full w-full scale-110 object-cover object-center opacity-35 blur-3xl"
                  />

                  {/* Mobile: crisp full-bleed poster */}
                  <img
                    src={coverUrl!}
                    alt={slide.title}
                    referrerPolicy="no-referrer"
                    loading={isActive ? 'eager' : 'lazy'}
                    decoding="async"
                    onError={() =>
                      setFailedHeroIds((prev) => {
                        const next = new Set(prev);
                        next.add(slideKey);
                        return next;
                      })
                    }
                    className="absolute inset-0 h-full w-full object-cover object-top opacity-60 md:hidden"
                  />

                  {/* Desktop: sharp unobstructed poster spanning 100% hero height flush right */}
                  <div className="absolute inset-y-0 right-0 hidden h-full w-[58%] md:flex md:justify-end lg:w-[50%]">
                    <div className="relative h-full w-full overflow-hidden">
                      <img
                        src={coverUrl!}
                        alt={slide.title}
                        referrerPolicy="no-referrer"
                        loading={isActive ? 'eager' : 'lazy'}
                        decoding="async"
                        onError={() =>
                          setFailedHeroIds((prev) => {
                            const next = new Set(prev);
                            next.add(slideKey);
                            return next;
                          })
                        }
                        className="h-full w-full object-cover object-top"
                      />
                      {/* Seamless left edge fade into dark hero canvas */}
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-[#060709] via-[#060709]/55 to-transparent"
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <div className="h-full w-full bg-gradient-to-br from-[#141720] via-[#0B0D12] to-[#060709]" />
              )}
            </div>
          );
        })}

        {/* Contrast Scrims (keep left text razor-sharp and blend bottom edge smoothly) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 bg-gradient-to-r from-[#060709] via-[#060709]/80 to-transparent md:w-[68%]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-32 bg-gradient-to-t from-[#060709] via-[#060709]/55 to-transparent"
        />

        {/* Foreground Content (entirely on the left so the poster on the right stays unobstructed) */}
        <div className="relative z-20 flex h-full w-full flex-col justify-between p-6 sm:p-10 md:w-[62%] lg:w-[56%]">
          <div className="flex items-center gap-4">
            <span className="font-mono text-xs tabular-nums text-zinc-300/90">
              Featured {String(activeSlide + 1).padStart(2, '0')} / {String(slides.length).padStart(2, '0')}
            </span>

            {slides.length > 1 && (
              <div className="flex items-center gap-1.5">
                {autoScrollEnabled && (
                  <button
                    type="button"
                    onClick={() => setIsPaused((p) => !p)}
                    aria-label={isPaused ? 'Resume auto-scroll' : 'Pause auto-scroll'}
                    className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#060709]/65 text-zinc-200 ring-1 ring-white/10 backdrop-blur-md transition-colors hover:bg-[#060709]/90 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                  >
                    {isPaused ? <Play className="h-3.5 w-3.5 fill-current" /> : <Pause className="h-3.5 w-3.5" />}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActiveSlide((prev) => (prev - 1 + slides.length) % slides.length)}
                  aria-label="Previous featured title"
                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#060709]/65 text-zinc-200 ring-1 ring-white/10 backdrop-blur-md transition-colors hover:bg-[#060709]/90 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setActiveSlide((prev) => (prev + 1) % slides.length)}
                  aria-label="Next featured title"
                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#060709]/65 text-zinc-200 ring-1 ring-white/10 backdrop-blur-md transition-colors hover:bg-[#060709]/90 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>

          <div className="my-auto max-w-xl py-4">
            <h2 className="text-3xl font-bold leading-[1.08] tracking-tight text-white [text-wrap:balance] sm:text-4xl lg:text-[3rem]">
              {currentHero.title}
            </h2>

            {metaParts.length > 0 && (
              <p className="mt-3 font-mono text-xs tabular-nums text-zinc-300/90 sm:text-[13px]">
                {metaParts.join(' · ')}
              </p>
            )}

            <div className="mt-6 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onSelect(currentHero)}
                className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-amber-500 px-5 py-2.5 text-sm font-semibold text-[#060709] shadow-lg shadow-amber-500/20 transition-all hover:bg-amber-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
              >
                <Play className="h-4 w-4 fill-current" />
                Play Now
              </button>
              <button
                type="button"
                onClick={() => onToggleSave(currentHero)}
                className={`inline-flex items-center gap-2 whitespace-nowrap rounded-lg border px-4 py-2.5 text-sm font-medium backdrop-blur-md transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                  isSaved
                    ? 'border-amber-400/50 bg-amber-500/20 text-amber-100 hover:bg-amber-500/30'
                    : 'border-white/15 bg-[#060709]/55 text-zinc-100 hover:border-white/30 hover:bg-[#060709]/80'
                }`}
              >
                {isSaved ? (
                  <>
                    <BookmarkCheck className="h-4 w-4" />
                    In My List
                  </>
                ) : (
                  <>
                    <Bookmark className="h-4 w-4" />
                    Save to List
                  </>
                )}
              </button>
            </div>
          </div>

          {slides.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Featured slides">
              {slides.map((slide, idx) => {
                const isActive = idx === activeSlide;
                const slideKey = slide.detail_path || slide.subject_id;
                return (
                  <button
                    key={`orig-dot-${slideKey}`}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    aria-label={`Show ${slide.title}`}
                    onClick={() => setActiveSlide(idx)}
                    className={`relative h-1.5 overflow-hidden rounded-full transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                      isActive ? 'w-10 bg-white/25' : 'w-4 bg-white/25 hover:bg-white/45'
                    }`}
                  >
                    {isActive && (
                      <span
                        key={`orig-prog-${slideKey}-${activeSlide}`}
                        className="absolute inset-0 origin-left rounded-full bg-amber-400"
                        style={
                          effectivePaused
                            ? { transform: 'scaleX(1)' }
                            : {
                                animation: `hero-progress ${AUTO_SCROLL_INTERVAL_MS}ms linear forwards`,
                              }
                        }
                      />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>
    );
  };

  const renderShelf = (
    id: string,
    title: string,
    shelfItems: MediaItem[],
    emptyText: string,
    onViewAll?: () => void
  ) => (
    <section aria-labelledby={id}>
      <div className="mb-4 flex items-center justify-between gap-4 border-b border-white/[0.06] pb-3">
        <h2 id={id} className="text-xl font-semibold tracking-tight text-white">
          {title}
        </h2>
        {onViewAll && (
          <button
            type="button"
            onClick={onViewAll}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-medium text-zinc-400 transition-colors hover:text-amber-400"
          >
            View all
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {dashLoading && shelfItems.length === 0 ? (
        renderSkeletonGrid(12)
      ) : shelfItems.length === 0 ? (
        <p className="py-8 text-sm text-zinc-500">{emptyText}</p>
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
          {shelfItems.slice(0, 12).map((item) => (
            <PosterCard
              key={`${id}-${item.detail_path || item.subject_id}`}
              item={item}
              onSelect={onSelect}
              isSaved={watchlistIds.has(item.subject_id)}
              isWatched={watchedIds.has(item.subject_id)}
              onToggleSave={onToggleSave}
            />
          ))}
        </div>
      )}
    </section>
  );

  const browseTitle =
    viewMode === 'movie'
      ? 'Movies'
      : viewMode === 'tv'
      ? 'TV Series'
      : viewMode === 'animation'
      ? 'Anime'
      : 'All Non-Translated';

  return (
    <div className="w-full pb-16">
      {/* Hero Spotlight opens straight below the header, matching HomeDashboard */}
      {viewMode === 'dashboard' && !searchQuery && renderHeroSection()}

      <div className="w-full px-4 pt-6 sm:px-6 lg:px-8">
      {/* Clean Browse View Header (hidden on dashboard so hero leads directly) */}
      {(viewMode !== 'dashboard' || searchQuery) && (
        <div className="mb-4 flex items-baseline justify-between gap-4">
          <h1 className="text-2xl font-semibold tracking-tight text-white">
            {searchQuery ? 'Non-Translated Search' : browseTitle}
          </h1>
          <span className="text-xs text-zinc-500">Original audio with subtitles</span>
        </div>
      )}

      {/* Search bar with autocomplete */}
      <div ref={searchWrapRef} className={viewMode === 'dashboard' && !searchQuery ? 'relative mb-6' : 'relative mb-4'}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void executeSearch(searchInput);
          }}
          className="flex items-center gap-2 rounded-xl bg-[#0D0F14]/90 px-3.5 py-2.5 ring-1 ring-white/[0.06] backdrop-blur-md transition-all focus-within:ring-amber-400/50"
        >
          <Search className="h-4 w-4 shrink-0 text-zinc-500" />
          <input
            type="text"
            value={searchInput}
            onFocus={() => setShowSuggest(true)}
            onChange={(e) => {
              setSearchInput(e.target.value);
              setShowSuggest(true);
            }}
            placeholder="Search non-translated movies, TV series, or anime..."
            className="w-full bg-transparent text-sm text-zinc-100 placeholder-zinc-500 focus:outline-none"
          />
          {searchInput && (
            <button
              type="button"
              onClick={() => {
                setSearchInput('');
                setSearchQuery(null);
                setSearchResults([]);
                setSuggestions([]);
              }}
              aria-label="Clear search"
              className="text-zinc-500 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          )}
          <button
            type="submit"
            className="shrink-0 rounded-lg bg-amber-500 px-3 py-1 text-xs font-semibold text-[#060709] transition-colors hover:bg-amber-400"
          >
            Search
          </button>
        </form>

        {showSuggest && suggestions.length > 0 && (
          <div className="absolute inset-x-0 top-full z-30 mt-1.5 overflow-hidden rounded-xl border border-white/[0.08] bg-[#0D0F14]/95 shadow-2xl backdrop-blur-xl">
            {suggestions.map((s, idx) => (
              <button
                key={`${s.title}-${idx}`}
                type="button"
                onClick={() => void executeSearch(s.title)}
                className="flex w-full items-center justify-between px-4 py-2.5 text-left text-sm text-zinc-200 transition-colors hover:bg-white/[0.06]"
              >
                <span className="truncate">{s.title}</span>
                {s.type && <span className="ml-3 text-[11px] text-zinc-500">{s.type}</span>}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Minimal inline view switcher (no boxes/borders) */}
      <div className="mb-8 flex flex-wrap items-center gap-6 border-b border-white/[0.06]">
        {VIEW_TABS.map((t) => {
          const active = viewMode === t.key && !searchQuery;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => {
                setSearchQuery(null);
                setSearchResults([]);
                if (t.key === 'tv' && (sort === 'Hottest' || sort === 'Latest')) {
                  setSort('ForYou');
                }
                setViewMode(t.key);
              }}
              className={`relative pb-3 text-sm font-medium transition-colors ${
                active ? 'text-white' : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              {t.label}
              {active && (
                <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-amber-500" />
              )}
            </button>
          );
        })}
      </div>

      {/* Active Search Results */}
      {searchQuery ? (
        <section>
          <div className="mb-5 flex items-center justify-between border-b border-white/10 pb-3">
            <h2 className="text-base font-semibold text-white">
              Results for &ldquo;{searchQuery}&rdquo;
            </h2>
            <button
              type="button"
              onClick={() => {
                setSearchQuery(null);
                setSearchInput('');
                setSearchResults([]);
              }}
              className="text-xs font-medium text-zinc-400 hover:text-white"
            >
              Back to {viewMode === 'dashboard' ? 'Dashboard' : 'Browse'}
            </button>
          </div>
          {searchLoading ? (
            <div className="flex items-center justify-center py-20 text-zinc-400">
              <Loader2 className="mr-2 h-5 w-5 animate-spin text-amber-400" />
              Searching...
            </div>
          ) : searchError ? (
            <p className="py-12 text-center text-sm text-amber-400">{searchError}</p>
          ) : searchResults.length === 0 ? (
            <p className="py-16 text-center text-sm text-zinc-500">
              No titles found for &ldquo;{searchQuery}&rdquo;.
            </p>
          ) : (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
              {searchResults.map((item) => (
                <PosterCard
                  key={item.detail_path || item.subject_id}
                  item={item}
                  onSelect={onSelect}
                  isSaved={watchlistIds.has(item.subject_id)}
                  isWatched={watchedIds.has(item.subject_id)}
                  onToggleSave={onToggleSave}
                />
              ))}
            </div>
          )}
        </section>
      ) : viewMode === 'dashboard' ? (
        <div className="space-y-12">
          {continueSection}
          {recentlyWatchedSection}

          {dashError &&
            trendingItems.length === 0 &&
            popularMovies.length === 0 &&
            popularSeries.length === 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/20 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
                <span>{dashError}</span>
                <button
                  type="button"
                  onClick={() => void loadDashboard()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/20"
                >
                  <RotateCw className="h-3.5 w-3.5" />
                  Retry
                </button>
              </div>
            )}

          {renderShelf(
            'orig-trending',
            'Trending Now',
            trendingItems,
            'No trending titles available right now.',
            () => openBrowseView('all', 'Hottest')
          )}

          {renderShelf(
            'orig-popular-movies',
            'Popular Movies',
            popularMovies,
            'No popular movies available right now.',
            () => openBrowseView('movie', 'Hottest')
          )}

          {renderShelf(
            'orig-popular-series',
            'Popular TV Series',
            popularSeries,
            'No popular TV series available right now.',
            () => openBrowseView('tv', 'ForYou')
          )}

          {renderShelf(
            'orig-anime',
            'Anime',
            animeItems,
            'No anime titles available right now.',
            () => openBrowseView('animation', 'Hottest')
          )}

          {renderShelf(
            'orig-top-rated',
            'Top Rated Movies',
            topRatedMovies,
            'No top rated movies available right now.',
            () => openBrowseView('movie', 'Rating')
          )}
        </div>
      ) : (
        <>
          <div className="mb-6 flex flex-wrap items-center gap-2.5 border-b border-white/10 pb-4">
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as OriginalSortOption)}
              aria-label="Sort"
              className="rounded-lg border border-white/[0.08] bg-[#0D0F14] px-3 py-1.5 text-xs text-zinc-100 transition-colors focus:border-amber-400/60 focus:outline-none"
            >
              {sortOptions.map((s) => (
                <option key={s} value={s}>
                  {SORT_LABELS[s] || s}
                </option>
              ))}
            </select>

            <select
              value={genre}
              onChange={(e) => setGenre(e.target.value)}
              aria-label="Genre"
              className="rounded-lg border border-white/[0.08] bg-[#0D0F14] px-3 py-1.5 text-xs text-zinc-100 transition-colors focus:border-amber-400/60 focus:outline-none"
            >
              <option value="ALL">All Genres</option>
              {genreOptions.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>

            <select
              value={country}
              onChange={(e) => setCountry(e.target.value)}
              aria-label="Country"
              className="rounded-lg border border-white/[0.08] bg-[#0D0F14] px-3 py-1.5 text-xs text-zinc-100 transition-colors focus:border-amber-400/60 focus:outline-none"
            >
              <option value="ALL">All Countries (excl. Nigeria)</option>
              {countryOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <select
              value={year}
              onChange={(e) => setYear(e.target.value)}
              aria-label="Year"
              className="rounded-lg border border-white/[0.08] bg-[#0D0F14] px-3 py-1.5 text-xs text-zinc-100 transition-colors focus:border-amber-400/60 focus:outline-none"
            >
              <option value="ALL">All Years</option>
              {yearOptions.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>

            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setSort('Hottest');
                  setGenre('ALL');
                  setCountry('ALL');
                  setYear('ALL');
                }}
                className="text-xs font-medium text-amber-400 hover:text-amber-300"
              >
                Reset
              </button>
            )}
          </div>

          {error && (
            <div className="mb-6 rounded-xl border border-amber-500/25 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
              {error}
            </div>
          )}

          {loading && items.length === 0 ? (
            renderSkeletonGrid(18)
          ) : items.length === 0 ? (
            <p className="py-16 text-center text-sm text-zinc-500">
              {error ? 'No titles could be loaded right now.' : 'No titles matched these filters.'}
            </p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                {items.map((item) => (
                  <PosterCard
                    key={item.detail_path || item.subject_id}
                    item={item}
                    onSelect={onSelect}
                    isSaved={watchlistIds.has(item.subject_id)}
                    isWatched={watchedIds.has(item.subject_id)}
                    onToggleSave={onToggleSave}
                  />
                ))}
              </div>
              {hasMore && (
                <div className="mt-10 flex justify-center">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void loadBrowse(viewMode, page + 1, true)}
                    className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-[#0D0F14] px-5 py-2.5 text-xs font-medium text-zinc-100 transition-colors hover:border-amber-400/40 hover:text-white disabled:opacity-50"
                  >
                    {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Load More
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}
      </div>
    </div>
  );
};

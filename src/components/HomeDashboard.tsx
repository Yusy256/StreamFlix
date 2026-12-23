import React, { useEffect, useMemo, useState } from 'react';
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
} from 'lucide-react';
import type { MediaItem } from '../types/media';
import { isSafeHttpsUrl } from '../services/catalog';
import { PosterCard } from './PosterCard';
import { SearchBar } from './SearchBar';

interface HomeDashboardProps {
  heroItems: MediaItem[];
  trendingMovies: MediaItem[];
  latestMovies: MediaItem[];
  trendingSeries: MediaItem[];
  latestSeries: MediaItem[];
  loading: boolean;
  trendingMoviesLoading: boolean;
  latestMoviesLoading: boolean;
  trendingSeriesLoading: boolean;
  latestSeriesLoading: boolean;
  autoScrollEnabled: boolean;
  isPublicPreview?: boolean;
  error: string | null;
  onRetry: () => void;
  onPlay: (item: MediaItem) => void;
  watchlistIds: Set<string>;
  onToggleSave: (item: MediaItem) => void;
  onBrowseMovies: (sort: 'HOTTEST' | 'LATEST') => void;
  onBrowseSeries: (sort: 'HOTTEST' | 'LATEST') => void;
  continueSection: React.ReactNode;
  recentlyWatchedSection?: React.ReactNode;
  // Search props
  searchInput: string;
  onSearchInputChange: (val: string) => void;
  onExecuteSearch: (raw: string) => void;
  recentSearches: string[];
  onRemoveRecent: (query: string) => void;
  onClearRecents: () => void;
  searchQuery: string | null;
  searchResults: MediaItem[];
  searchLoading: boolean;
  searchError: string | null;
  onClearSearch: () => void;
}

const AUTO_SCROLL_INTERVAL_MS = 6000;

export const HomeDashboard: React.FC<HomeDashboardProps> = ({
  heroItems,
  trendingMovies,
  latestMovies,
  trendingSeries,
  latestSeries,
  loading,
  trendingMoviesLoading,
  latestMoviesLoading,
  trendingSeriesLoading,
  latestSeriesLoading,
  autoScrollEnabled,
  isPublicPreview = false,
  error,
  onRetry,
  onPlay,
  watchlistIds,
  onToggleSave,
  onBrowseMovies,
  onBrowseSeries,
  continueSection,
  recentlyWatchedSection,
  searchInput,
  onSearchInputChange,
  onExecuteSearch,
  recentSearches,
  onRemoveRecent,
  onClearRecents,
  searchQuery,
  searchResults,
  searchLoading,
  searchError,
  onClearSearch,
}) => {
  const [activeSlide, setActiveSlide] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [failedHeroIds, setFailedHeroIds] = useState<Set<string>>(() => new Set());
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setPrefersReducedMotion(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const slides = useMemo(() => heroItems.slice(0, 8), [heroItems]);

  useEffect(() => {
    if (activeSlide >= slides.length && slides.length > 0) {
      setActiveSlide(0);
    }
  }, [activeSlide, slides.length]);

  const effectivePaused = !autoScrollEnabled || isPaused || isHovered || prefersReducedMotion;

  useEffect(() => {
    if (slides.length <= 1 || effectivePaused) return;
    const timer = window.setInterval(() => {
      setActiveSlide((prev) => (prev + 1) % slides.length);
    }, AUTO_SCROLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [slides.length, effectivePaused]);

  const currentHero = slides[activeSlide] || null;

  const goPrev = () => {
    if (slides.length <= 1) return;
    setActiveSlide((prev) => (prev - 1 + slides.length) % slides.length);
  };

  const goNext = () => {
    if (slides.length <= 1) return;
    setActiveSlide((prev) => (prev + 1) % slides.length);
  };

  const renderHeroImage = (item: MediaItem, isActive: boolean) => {
    const bannerUrl = isSafeHttpsUrl(item.banner_image);
    const coverUrl = isSafeHttpsUrl(item.cover);
    const hasBanner = Boolean(bannerUrl) && !failedHeroIds.has(`${item.subject_id}:b`);
    const hasCover = Boolean(coverUrl) && !failedHeroIds.has(`${item.subject_id}:c`);

    if (hasBanner) {
      return (
        <img
          src={bannerUrl!}
          alt={item.title}
          referrerPolicy="no-referrer"
          loading={isActive ? 'eager' : 'lazy'}
          onError={() =>
            setFailedHeroIds((prev) => {
              const next = new Set(prev);
              next.add(`${item.subject_id}:b`);
              return next;
            })
          }
          className="h-full w-full object-cover object-center"
        />
      );
    }

    if (hasCover) {
      return (
        <div className="relative h-full w-full overflow-hidden bg-[#060709]">
          <img
            src={coverUrl!}
            alt=""
            aria-hidden="true"
            referrerPolicy="no-referrer"
            className="h-full w-full scale-110 object-cover opacity-35 blur-2xl"
          />
          <img
            src={coverUrl!}
            alt={item.title}
            referrerPolicy="no-referrer"
            loading={isActive ? 'eager' : 'lazy'}
            onError={() =>
              setFailedHeroIds((prev) => {
                const next = new Set(prev);
                next.add(`${item.subject_id}:c`);
                return next;
              })
            }
            className="absolute bottom-6 right-8 hidden h-[82%] aspect-[3/4] rounded-xl object-cover shadow-2xl ring-1 ring-white/15 md:block"
          />
        </div>
      );
    }

    return (
      <div className="h-full w-full bg-gradient-to-br from-[#141720] via-[#0B0D12] to-[#060709]" />
    );
  };

  const renderHeroSection = () => {
    if (loading && slides.length === 0) {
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
    const hasBanner =
      Boolean(isSafeHttpsUrl(currentHero.banner_image)) &&
      !failedHeroIds.has(`${currentHero.subject_id}:b`);

    return (
      <section
        aria-label="Featured TV series carousel"
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        onFocus={() => setIsHovered(true)}
        onBlur={() => setIsHovered(false)}
        className="group relative h-[380px] w-full overflow-hidden bg-[#060709] sm:h-[440px] lg:h-[500px]"
      >
        {/* Cross-fading Slides */}
        {slides.map((slide, idx) => {
          const isActive = idx === activeSlide;
          return (
            <div
              key={`hero-${slide.subject_id}`}
              aria-hidden={!isActive}
              className={`absolute inset-0 transition-opacity duration-700 ease-out ${
                isActive ? 'z-0 opacity-100' : 'pointer-events-none z-0 opacity-0'
              }`}
            >
              {renderHeroImage(slide, isActive)}
            </div>
          );
        })}

        {/* Measured Contrast Scrims */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 bg-gradient-to-r from-[#060709]/95 via-[#060709]/65 to-[#060709]/10"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 bg-gradient-to-t from-[#060709] via-transparent to-[#060709]/25"
        />

        {/* Foreground Content */}
        <div className="relative z-20 flex h-full flex-col justify-between p-6 sm:p-10">
          <div className="flex items-center justify-between gap-4">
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
                  onClick={goPrev}
                  aria-label="Previous featured series"
                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#060709]/65 text-zinc-200 ring-1 ring-white/10 backdrop-blur-md transition-colors hover:bg-[#060709]/90 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={goNext}
                  aria-label="Next featured series"
                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#060709]/65 text-zinc-200 ring-1 ring-white/10 backdrop-blur-md transition-colors hover:bg-[#060709]/90 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
            <div className={hasBanner ? 'max-w-xl' : 'max-w-xl lg:max-w-lg'}>
              <h1 className="text-3xl font-bold leading-[1.08] tracking-tight text-white [text-wrap:balance] sm:text-4xl lg:text-[2.85rem]">
                {currentHero.title}
              </h1>

              {metaParts.length > 0 && (
                <p className="mt-3 font-mono text-xs tabular-nums text-zinc-300/90 sm:text-[13px]">
                  {metaParts.join(' · ')}
                </p>
              )}

              <div className="mt-6 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => onPlay(currentHero)}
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
                  return (
                    <button
                      key={`dot-${slide.subject_id}`}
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
                          key={`prog-${slide.subject_id}-${activeSlide}`}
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
        </div>
      </section>
    );
  };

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

  const renderShelf = (
    id: string,
    title: string,
    items: MediaItem[],
    isLoading: boolean,
    emptyText: string,
    onViewAll: () => void
  ) => (
    <section aria-labelledby={id}>
      <div className="mb-4 flex items-center justify-between gap-4 border-b border-white/[0.06] pb-3">
        <h2 id={id} className="text-xl font-semibold tracking-tight text-white">
          {title}
        </h2>
        <button
          type="button"
          onClick={onViewAll}
          className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-medium text-zinc-400 transition-colors hover:text-amber-400"
        >
          View all
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>
      {isLoading && items.length === 0 ? (
        renderSkeletonGrid(12)
      ) : items.length === 0 ? (
        <p className="py-8 text-sm text-zinc-500">{emptyText}</p>
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
          {items.slice(0, 12).map((item) => (
            <PosterCard
              key={`${id}-${item.subject_id}`}
              item={item}
              onSelect={onPlay}
              isSaved={watchlistIds.has(item.subject_id)}
              onToggleSave={onToggleSave}
            />
          ))}
        </div>
      )}
    </section>
  );

  return (
    <div className="w-full pb-16">
      {/* Top Auto-Scrolling Hero Dashboard (Full-Bleed Edge-to-Edge) */}
      {!searchQuery && renderHeroSection()}

      <div className="w-full px-4 pt-6 sm:px-6 lg:px-8">
      {/* Instant Search Bar with Recently Searched Queries */}
      <SearchBar
        value={searchInput}
        onChange={onSearchInputChange}
        onSubmit={onExecuteSearch}
        onClear={onClearSearch}
        onOpenDirect={onPlay}
        recentSearches={recentSearches}
        onRemoveRecent={onRemoveRecent}
        onClearRecents={onClearRecents}
        placeholder="Search movies and TV series by title or ID..."
        className="mb-10"
      />

      {/* Active Search Results View */}
      {searchQuery ? (
        <section>
          <div className="mb-5 flex items-center justify-between border-b border-white/10 pb-3">
            <h2 className="text-lg font-semibold text-white">
              Results for &ldquo;{searchQuery}&rdquo;
            </h2>
            <button
              type="button"
              onClick={onClearSearch}
              className="text-xs font-medium text-zinc-400 hover:text-white"
            >
              Back to Home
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
                  key={item.subject_id}
                  item={item}
                  onSelect={onPlay}
                  isSaved={watchlistIds.has(item.subject_id)}
                  onToggleSave={onToggleSave}
                />
              ))}
            </div>
          )}
        </section>
      ) : (
        <div className="space-y-12">
          {/* Cloud-Synced Continue Watching */}
          {continueSection}

          {/* Recently Watched (all watched movies & series) */}
          {recentlyWatchedSection}

          {/* Subtle notice when using unauthenticated public preview feed */}
          {isPublicPreview && !loading && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/20 bg-amber-500/5 px-4 py-2.5 text-xs text-amber-200/90">
              <span>
                Showing the YOCINEMA public catalog preview. Add{' '}
                <code className="font-mono text-amber-300">YOCINEMA_API_KEY</code> in server
                secrets to unlock the full catalog, episodes, and video streaming.
              </span>
            </div>
          )}

          {/* Error Notice */}
          {error &&
            trendingMovies.length === 0 &&
            latestMovies.length === 0 &&
            trendingSeries.length === 0 &&
            latestSeries.length === 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/20 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
                <span>{error}</span>
                <button
                  type="button"
                  onClick={onRetry}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/20"
                >
                  <RotateCw className="h-3.5 w-3.5" />
                  Retry
                </button>
              </div>
            )}

          {renderShelf(
            'popular-movies-heading',
            'Popular Movies',
            trendingMovies,
            trendingMoviesLoading,
            'No popular movies available right now.',
            () => onBrowseMovies('HOTTEST')
          )}

          {renderShelf(
            'popular-series-heading',
            'Popular TV Series',
            trendingSeries,
            trendingSeriesLoading,
            'No popular TV series available right now.',
            () => onBrowseSeries('HOTTEST')
          )}

          {renderShelf(
            'latest-movies-heading',
            'Latest Movies',
            latestMovies,
            latestMoviesLoading,
            'No latest movies available right now.',
            () => onBrowseMovies('LATEST')
          )}

          {renderShelf(
            'latest-series-heading',
            'Latest TV Series',
            latestSeries,
            latestSeriesLoading,
            'No latest TV series available right now.',
            () => onBrowseSeries('LATEST')
          )}
        </div>
      )}
      </div>
    </div>
  );
};

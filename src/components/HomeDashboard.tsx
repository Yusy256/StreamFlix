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
  Search,
  X,
} from 'lucide-react';
import type { MovieBoxItem, MovieBoxSuggestion } from '../types/media';
import { isNumericSubjectId, isSafeHttpsUrl } from '../services/moviebox';
import { PosterCard } from './PosterCard';

interface HomeDashboardProps {
  heroItems: MovieBoxItem[];
  trendingMovies: MovieBoxItem[];
  latestMovies: MovieBoxItem[];
  extraSections: Array<{ title: string; items: MovieBoxItem[] }>;
  loading: boolean;
  trendingLoading: boolean;
  latestLoading: boolean;
  error: string | null;
  onRetry: () => void;
  onPlay: (item: MovieBoxItem) => void;
  watchlistIds: Set<string>;
  onToggleSave: (item: MovieBoxItem) => void;
  onBrowseTrending: () => void;
  onBrowseLatest: () => void;
  continueSection: React.ReactNode;
  // Search props
  searchInput: string;
  onSearchInputChange: (val: string) => void;
  suggestions: MovieBoxSuggestion[];
  showSuggestions: boolean;
  onShowSuggestionsChange: (show: boolean) => void;
  onExecuteSearch: (raw: string) => void;
  searchQuery: string | null;
  searchResults: MovieBoxItem[];
  searchLoading: boolean;
  searchError: string | null;
  onClearSearch: () => void;
  searchBoxRef: React.RefObject<HTMLDivElement | null>;
}

const AUTO_SCROLL_INTERVAL_MS = 6000;

export const HomeDashboard: React.FC<HomeDashboardProps> = ({
  heroItems,
  trendingMovies,
  latestMovies,
  extraSections,
  loading,
  trendingLoading,
  latestLoading,
  error,
  onRetry,
  onPlay,
  watchlistIds,
  onToggleSave,
  onBrowseTrending,
  onBrowseLatest,
  continueSection,
  searchInput,
  onSearchInputChange,
  suggestions,
  showSuggestions,
  onShowSuggestionsChange,
  onExecuteSearch,
  searchQuery,
  searchResults,
  searchLoading,
  searchError,
  onClearSearch,
  searchBoxRef,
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

  useEffect(() => {
    if (slides.length <= 1 || isPaused || isHovered || prefersReducedMotion) return;
    const timer = window.setInterval(() => {
      setActiveSlide((prev) => (prev + 1) % slides.length);
    }, AUTO_SCROLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [slides.length, isPaused, isHovered, prefersReducedMotion]);

  const currentHero = slides[activeSlide] || null;

  const goPrev = () => {
    if (slides.length <= 1) return;
    setActiveSlide((prev) => (prev - 1 + slides.length) % slides.length);
  };

  const goNext = () => {
    if (slides.length <= 1) return;
    setActiveSlide((prev) => (prev + 1) % slides.length);
  };

  const renderHeroImage = (item: MovieBoxItem, isActive: boolean) => {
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
        <div className="relative h-full w-full overflow-hidden bg-[#0D1016]">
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
      <div className="h-full w-full bg-gradient-to-br from-[#171B26] via-[#0E1118] to-[#08090B]" />
    );
  };

  const renderHeroSection = () => {
    if (loading && slides.length === 0) {
      return (
        <section className="relative mb-8 h-[360px] w-full animate-pulse overflow-hidden rounded-2xl border border-white/[0.06] bg-[#101319] sm:h-[420px] lg:h-[460px]">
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
        aria-label="Featured movies carousel"
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        onFocus={() => setIsHovered(true)}
        onBlur={() => setIsHovered(false)}
        className="group relative mb-8 h-[360px] w-full overflow-hidden rounded-2xl border border-white/[0.08] bg-[#0D1016] sm:h-[420px] lg:h-[460px]"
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
          className="pointer-events-none absolute inset-0 z-10 bg-gradient-to-r from-[#08090B]/95 via-[#08090B]/65 to-[#08090B]/15"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 bg-gradient-to-t from-[#08090B]/95 via-transparent to-[#08090B]/25"
        />

        {/* Foreground Content */}
        <div className="relative z-20 flex h-full flex-col justify-between p-6 sm:p-10">
          {/* Top Bar inside Hero: Slide Counter + Auto-Scroll Controls */}
          <div className="flex items-center justify-between gap-4">
            <span className="font-mono text-xs tabular-nums text-zinc-300/90">
              Featured {String(activeSlide + 1).padStart(2, '0')} / {String(slides.length).padStart(2, '0')}
            </span>

            {slides.length > 1 && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setIsPaused((p) => !p)}
                  aria-label={isPaused ? 'Resume auto-scroll' : 'Pause auto-scroll'}
                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-black/50 text-zinc-200 backdrop-blur-sm transition-colors hover:bg-black/80 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  {isPaused ? <Play className="h-3.5 w-3.5 fill-current" /> : <Pause className="h-3.5 w-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={goPrev}
                  aria-label="Previous featured movie"
                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-black/50 text-zinc-200 backdrop-blur-sm transition-colors hover:bg-black/80 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={goNext}
                  aria-label="Next featured movie"
                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-black/50 text-zinc-200 backdrop-blur-sm transition-colors hover:bg-black/80 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>

          {/* Bottom Content + Slide Indicator Strip */}
          <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
            <div className={hasBanner ? 'max-w-xl' : 'max-w-xl lg:max-w-lg'}>
              <h1 className="font-display text-3xl font-bold leading-[1.08] tracking-tight text-white [text-wrap:balance] sm:text-4xl lg:text-[2.75rem]">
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
                  className="inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
                >
                  <Play className="h-4 w-4 fill-current" />
                  Play Now
                </button>
                <button
                  type="button"
                  onClick={() => onToggleSave(currentHero)}
                  className={`inline-flex items-center gap-2 whitespace-nowrap rounded-lg border px-4 py-2.5 text-sm font-medium backdrop-blur-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                    isSaved
                      ? 'border-indigo-400/50 bg-indigo-500/20 text-indigo-100 hover:bg-indigo-500/30'
                      : 'border-white/20 bg-black/40 text-zinc-100 hover:border-white/35 hover:bg-black/60'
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

            {/* Interactive Slide Switcher Dots / Bars */}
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
                      className={`group/dot relative h-1.5 overflow-hidden rounded-full transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                        isActive ? 'w-10 bg-white/25' : 'w-4 bg-white/25 hover:bg-white/45'
                      }`}
                    >
                      {isActive && (
                        <span
                          key={`prog-${slide.subject_id}-${activeSlide}`}
                          className="absolute inset-0 origin-left rounded-full bg-indigo-400"
                          style={
                            isPaused || isHovered || prefersReducedMotion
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

  const renderSkeletonGrid = (count = 6) => (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="animate-pulse">
          <div className="aspect-[3/4] w-full rounded-lg bg-[#12141A]" />
          <div className="mt-2.5 h-3.5 w-3/4 rounded bg-[#12141A]" />
          <div className="mt-1.5 h-3 w-1/2 rounded bg-[#12141A]" />
        </div>
      ))}
    </div>
  );

  return (
    <div className="mx-auto max-w-[1360px] px-4 pb-16 pt-6 sm:px-6 lg:px-8">
      {/* Top Auto-Scrolling Hero Dashboard */}
      {!searchQuery && renderHeroSection()}

      {/* Compact Instant Search Bar */}
      <div ref={searchBoxRef} className="relative mb-10">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onExecuteSearch(searchInput);
          }}
          className="flex items-center gap-2 rounded-xl border border-white/12 bg-[#101319] px-4 py-1 focus-within:border-indigo-500"
        >
          <Search className="h-4 w-4 shrink-0 text-zinc-500" />
          <input
            type="text"
            value={searchInput}
            onFocus={() => onShowSuggestionsChange(true)}
            onChange={(e) => {
              onSearchInputChange(e.target.value);
              onShowSuggestionsChange(true);
            }}
            placeholder="Search any movie, TV series, or paste a MovieBox ID..."
            className="w-full bg-transparent py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none"
          />
          {searchInput && (
            <button
              type="button"
              onClick={() => {
                onSearchInputChange('');
                onClearSearch();
              }}
              className="text-zinc-500 hover:text-zinc-200"
              aria-label="Clear search"
            >
              <X className="h-4 w-4" />
            </button>
          )}
          <button
            type="submit"
            className="shrink-0 whitespace-nowrap rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-indigo-500"
          >
            Search
          </button>
        </form>

        {showSuggestions && suggestions.length > 0 && (
          <div className="absolute inset-x-0 top-full z-50 mt-2 overflow-hidden rounded-xl border border-white/10 bg-[#11141B] shadow-2xl">
            {suggestions.map((sug, i) => (
              <button
                key={`${sug.title}-${sug.subject_id}-${i}`}
                type="button"
                onClick={() => {
                  onSearchInputChange(sug.title);
                  if (sug.subject_id && isNumericSubjectId(sug.subject_id)) {
                    onPlay({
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
                    onExecuteSearch(sug.title);
                  }
                }}
                className="flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left text-sm text-zinc-200 transition-colors hover:bg-white/[0.06]"
              >
                <span className="truncate">{sug.title}</span>
                {sug.type && (
                  <span className="shrink-0 font-mono text-[11px] text-zinc-500">
                    {sug.type}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Active Search Results View */}
      {searchQuery ? (
        <section>
          <div className="mb-5 flex items-center justify-between border-b border-white/10 pb-3">
            <h2 className="font-display text-lg font-semibold text-white">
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
              <Loader2 className="mr-2 h-5 w-5 animate-spin text-indigo-400" />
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

          {/* Error Notice */}
          {error && trendingMovies.length === 0 && latestMovies.length === 0 && (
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

          {/* Trending Movies */}
          <section aria-labelledby="trending-movies-heading">
            <div className="mb-4 flex items-center justify-between gap-4 border-b border-white/[0.06] pb-3">
              <div>
                <h2
                  id="trending-movies-heading"
                  className="font-display text-lg font-semibold tracking-tight text-white"
                >
                  Trending Movies
                </h2>
              </div>
              <button
                type="button"
                onClick={onBrowseTrending}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-medium text-zinc-400 transition-colors hover:text-white"
              >
                View all
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
            {trendingLoading && trendingMovies.length === 0 ? (
              renderSkeletonGrid(12)
            ) : trendingMovies.length === 0 ? (
              <p className="py-8 text-sm text-zinc-500">No trending movies available right now.</p>
            ) : (
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                {trendingMovies.slice(0, 12).map((item) => (
                  <PosterCard
                    key={`trending-${item.subject_id}`}
                    item={item}
                    onSelect={onPlay}
                    isSaved={watchlistIds.has(item.subject_id)}
                    onToggleSave={onToggleSave}
                  />
                ))}
              </div>
            )}
          </section>

          {/* Latest Movies */}
          <section aria-labelledby="latest-movies-heading">
            <div className="mb-4 flex items-center justify-between gap-4 border-b border-white/[0.06] pb-3">
              <div>
                <h2
                  id="latest-movies-heading"
                  className="font-display text-lg font-semibold tracking-tight text-white"
                >
                  Latest Movies
                </h2>
              </div>
              <button
                type="button"
                onClick={onBrowseLatest}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-medium text-zinc-400 transition-colors hover:text-white"
              >
                View all
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
            {latestLoading && latestMovies.length === 0 ? (
              renderSkeletonGrid(12)
            ) : latestMovies.length === 0 ? (
              <p className="py-8 text-sm text-zinc-500">No latest movies available right now.</p>
            ) : (
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                {latestMovies.slice(0, 12).map((item) => (
                  <PosterCard
                    key={`latest-${item.subject_id}`}
                    item={item}
                    onSelect={onPlay}
                    isSaved={watchlistIds.has(item.subject_id)}
                    onToggleSave={onToggleSave}
                  />
                ))}
              </div>
            )}
          </section>

          {/* Additional Deduplicated Shelves */}
          {extraSections.map((section) => (
            <section key={`home-section-${section.title}`}>
              <div className="mb-4 flex items-baseline justify-between gap-4 border-b border-white/[0.06] pb-3">
                <h2 className="font-display text-base font-semibold tracking-tight text-white">
                  {section.title}
                </h2>
                <span className="font-mono text-[11px] tabular-nums text-zinc-500">
                  {section.items.length}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                {section.items.slice(0, 12).map((item) => (
                  <PosterCard
                    key={`${section.title}-${item.subject_id}`}
                    item={item}
                    onSelect={onPlay}
                    isSaved={watchlistIds.has(item.subject_id)}
                    onToggleSave={onToggleSave}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
};

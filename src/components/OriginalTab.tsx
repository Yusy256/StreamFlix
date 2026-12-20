import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Search, X } from 'lucide-react';
import type { MediaItem, MediaSuggestion } from '../types/media';
import {
  getOriginalBrowse,
  getOriginalFilters,
  getOriginalSuggestions,
  searchOriginal,
  type OriginalSortOption,
  type OriginalTypeFilter,
} from '../services/original';
import { PosterCard } from './PosterCard';

interface OriginalTabProps {
  onSelect: (item: MediaItem) => void;
  watchlistIds: Set<string>;
  watchedIds: Set<string>;
  onToggleSave: (item: MediaItem) => void;
}

const TYPE_TABS: Array<{ key: OriginalTypeFilter; label: string }> = [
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

export const OriginalTab: React.FC<OriginalTabProps> = ({
  onSelect,
  watchlistIds,
  watchedIds,
  onToggleSave,
}) => {
  const [typeFilter, setTypeFilter] = useState<OriginalTypeFilter>('movie');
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
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState<string | null>(null);
  const [searchResults, setSearchResults] = useState<MediaItem[]>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<MediaSuggestion[]>([]);
  const [showSuggest, setShowSuggest] = useState(false);
  const searchWrapRef = useRef<HTMLDivElement | null>(null);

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

  const loadBrowse = useCallback(
    async (nextPage: number, append: boolean) => {
      setLoading(true);
      setError(null);
      try {
        const res = await getOriginalBrowse({
          type: typeFilter,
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
    [typeFilter, sort, genre, country, year]
  );

  useEffect(() => {
    if (!searchQuery) {
      void loadBrowse(1, false);
    }
  }, [loadBrowse, searchQuery]);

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

  const hasFilters = sort !== 'Hottest' || genre !== 'ALL' || country !== 'ALL' || year !== 'ALL';

  return (
    <div className="mx-auto max-w-[1360px] px-4 pb-16 pt-8 sm:px-6 lg:px-8">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">Non-Translated</h1>
          <p className="mt-1 text-xs text-zinc-400">
            Original-language movies, TV series, and anime with subtitles.
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-lg border border-white/10 bg-[#101319] p-1">
          {TYPE_TABS.map((t) => {
            const active = typeFilter === t.key && !searchQuery;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => {
                  setSearchQuery(null);
                  setSearchResults([]);
                  setTypeFilter(t.key);
                }}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? 'bg-amber-500 font-semibold text-[#08090B]'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Search bar with autocomplete */}
      <div ref={searchWrapRef} className="relative mb-5">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void executeSearch(searchInput);
          }}
          className="flex items-center gap-2 rounded-xl border border-white/10 bg-[#101319] px-3.5 py-2.5 focus-within:border-amber-500/70"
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
            className="shrink-0 rounded-lg bg-amber-500 px-3 py-1 text-xs font-semibold text-[#08090B] hover:bg-amber-400"
          >
            Search
          </button>
        </form>

        {showSuggest && suggestions.length > 0 && (
          <div className="absolute inset-x-0 top-full z-30 mt-1.5 overflow-hidden rounded-xl border border-white/10 bg-[#101319] shadow-2xl">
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
              Back to Browse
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
      ) : (
        <>
          <div className="mb-6 flex flex-wrap items-center gap-2.5 border-b border-white/10 pb-4">
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as OriginalSortOption)}
              aria-label="Sort"
              className="rounded-lg border border-white/10 bg-[#101319] px-3 py-1.5 text-xs text-zinc-100 focus:border-amber-500 focus:outline-none"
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
              className="rounded-lg border border-white/10 bg-[#101319] px-3 py-1.5 text-xs text-zinc-100 focus:border-amber-500 focus:outline-none"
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
              className="rounded-lg border border-white/10 bg-[#101319] px-3 py-1.5 text-xs text-zinc-100 focus:border-amber-500 focus:outline-none"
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
              className="rounded-lg border border-white/10 bg-[#101319] px-3 py-1.5 text-xs text-zinc-100 focus:border-amber-500 focus:outline-none"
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
            <div className="flex items-center justify-center py-24 text-zinc-400">
              <Loader2 className="mr-2 h-5 w-5 animate-spin text-amber-400" />
              Loading non-translated catalog...
            </div>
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
                    onClick={() => void loadBrowse(page + 1, true)}
                    className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-[#11141B] px-5 py-2.5 text-xs font-medium text-zinc-100 hover:border-white/30 disabled:opacity-50"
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
  );
};

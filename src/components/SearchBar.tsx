import React, { useEffect, useRef, useState } from 'react';
import { Clock, Search, X } from 'lucide-react';
import type { MediaItem, MediaSuggestion } from '../types/media';
import { getCatalogSuggestions, isNumericSubjectId } from '../services/catalog';

interface SearchBarProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: (query: string) => void;
  onClear: () => void;
  onOpenDirect?: (item: MediaItem) => void;
  recentSearches: string[];
  onRemoveRecent: (query: string) => void;
  onClearRecents: () => void;
  placeholder?: string;
  className?: string;
  filterType?: 'Movie' | 'Series';
}

export const SearchBar: React.FC<SearchBarProps> = ({
  value,
  onChange,
  onSubmit,
  onClear,
  onOpenDirect,
  recentSearches,
  onRemoveRecent,
  onClearRecents,
  placeholder = 'Search TV series by title or ID...',
  className = '',
  filterType,
}) => {
  const [suggestions, setSuggestions] = useState<MediaSuggestion[]>([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const boxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const trimmed = value.trim();
    if (trimmed.length < 2 || isNumericSubjectId(trimmed)) {
      setSuggestions([]);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      getCatalogSuggestions(trimmed, controller.signal)
        .then((list) => {
          if (controller.signal.aborted) return;
          const filtered = filterType
            ? list.filter((s) => !s.type || s.type === filterType)
            : list;
          setSuggestions(filtered.slice(0, 7));
        })
        .catch(() => {
          if (!controller.signal.aborted) setSuggestions([]);
        });
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [value, filterType]);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!value.trim()) return;
    setShowSuggestions(false);
    onSubmit(value.trim());
  };

  return (
    <div ref={boxRef} className={className}>
      <div className="relative">
        <form
          onSubmit={handleFormSubmit}
          className="flex items-center gap-2 rounded-xl bg-[#0D0F14]/90 px-4 py-1.5 backdrop-blur-md ring-1 ring-white/[0.06] transition-shadow focus-within:ring-amber-400/50"
        >
          <Search className="h-4 w-4 shrink-0 text-zinc-500" />
          <input
            type="text"
            value={value}
            onFocus={() => setShowSuggestions(true)}
            onChange={(e) => {
              onChange(e.target.value);
              setShowSuggestions(true);
            }}
            placeholder={placeholder}
            className="w-full bg-transparent py-2.5 text-sm text-zinc-100 placeholder-zinc-500 focus:outline-none"
          />
          {value && (
            <button
              type="button"
              onClick={() => {
                onChange('');
                setSuggestions([]);
                onClear();
              }}
              className="text-zinc-500 transition-colors hover:text-zinc-200"
              aria-label="Clear search"
            >
              <X className="h-4 w-4" />
            </button>
          )}
          <button
            type="submit"
            className="shrink-0 whitespace-nowrap rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-[#060709] transition-colors hover:bg-amber-400"
          >
            Search
          </button>
        </form>

        {showSuggestions && suggestions.length > 0 && (
          <div className="absolute inset-x-0 top-full z-50 mt-2 overflow-hidden rounded-xl border border-white/[0.08] bg-[#0D0F14]/95 shadow-2xl backdrop-blur-xl">
            {suggestions.map((sug, i) => (
              <button
                key={`${sug.title}-${sug.subject_id}-${i}`}
                type="button"
                onClick={() => {
                  setShowSuggestions(false);
                  onChange(sug.title);
                  if (onOpenDirect && sug.subject_id && isNumericSubjectId(sug.subject_id)) {
                    onOpenDirect({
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
                    onSubmit(sug.title);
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

      {/* Recently Searched Queries */}
      {recentSearches.length > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1 text-zinc-500">
            <Clock className="h-3 w-3" />
            Recent:
          </span>
          {recentSearches.map((q) => (
            <div
              key={q}
              className="inline-flex items-center gap-1 rounded-md bg-white/[0.05] pl-2.5 pr-1 py-1 text-zinc-300 transition-colors hover:bg-white/[0.1]"
            >
              <button
                type="button"
                onClick={() => {
                  setShowSuggestions(false);
                  onChange(q);
                  onSubmit(q);
                }}
                className="max-w-[160px] truncate text-left hover:text-white"
              >
                {q}
              </button>
              <button
                type="button"
                onClick={() => onRemoveRecent(q)}
                aria-label={`Remove ${q} from recent searches`}
                className="rounded p-0.5 text-zinc-500 hover:bg-white/10 hover:text-zinc-200"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={onClearRecents}
            className="ml-auto text-[11px] text-zinc-500 transition-colors hover:text-zinc-200"
          >
            Clear recent
          </button>
        </div>
      )}
    </div>
  );
};

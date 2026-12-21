import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bookmark, BookmarkCheck, Check, Play } from 'lucide-react';
import type { MediaItem } from '../types/media';
import { isSafeHttpsUrl } from '../services/catalog';
import { isOriginalMediaItem, prefetchStreamForItem } from '../services/streamPrefetch';

interface PosterCardProps {
  item: MediaItem;
  onSelect: (item: MediaItem) => void;
  progressPercent?: number;
  subtitleLabel?: string;
  isSaved?: boolean;
  isWatched?: boolean;
  onToggleSave?: (item: MediaItem) => void;
}

export const PosterCard: React.FC<PosterCardProps> = ({
  item,
  onSelect,
  progressPercent,
  subtitleLabel,
  isSaved = false,
  isWatched = false,
  onToggleSave,
}) => {
  const [imgError, setImgError] = useState(false);
  const prefetchTimerRef = useRef<number | null>(null);
  const coverUrl = isSafeHttpsUrl(item.cover);
  const showImage = Boolean(coverUrl && !imgError);

  const schedulePrefetch = useCallback(() => {
    if (prefetchTimerRef.current !== null) return;
    prefetchTimerRef.current = window.setTimeout(() => {
      prefetchTimerRef.current = null;
      prefetchStreamForItem(item);
    }, 160);
  }, [item]);

  const cancelPrefetch = useCallback(() => {
    if (prefetchTimerRef.current !== null) {
      window.clearTimeout(prefetchTimerRef.current);
      prefetchTimerRef.current = null;
    }
  }, []);

  useEffect(() => cancelPrefetch, [cancelPrefetch]);

  const isOriginal = isOriginalMediaItem(item);
  const topRightLabel = (() => {
    if (isOriginal) {
      return item.subject_type === 2 || item.type === 'Series' ? 'TV Series' : 'Movie';
    }
    const rawVj = (item.vj_name || '').trim();
    if (rawVj) {
      return /^vj\b/i.test(rawVj) ? rawVj : `VJ ${rawVj}`;
    }
    const langMatch = (item.language || '').match(/\(([^)]+)\)/);
    if (langMatch?.[1]) {
      const name = langMatch[1].trim();
      return /^vj\b/i.test(name) ? name : `VJ ${name}`;
    }
    return null;
  })();

  const metaParts: string[] = [];
  if (subtitleLabel) {
    metaParts.push(subtitleLabel);
  } else {
    if (item.type === 'Series') {
      metaParts.push('Series');
    } else if (item.type === 'Movie') {
      metaParts.push('Movie');
    }
    if (item.year) {
      metaParts.push(item.year);
    }
    if (item.imdb_rating && item.imdb_rating !== '0') {
      metaParts.push(item.imdb_rating);
    }
  }

  return (
    <div
      className="group relative flex w-full flex-col text-left"
      onMouseEnter={schedulePrefetch}
      onMouseLeave={cancelPrefetch}
    >
      <button
        type="button"
        onFocus={schedulePrefetch}
        onBlur={cancelPrefetch}
        onClick={() => onSelect(item)}
        className="w-full text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/80 rounded-lg"
      >
        <div className="relative aspect-[3/4] w-full overflow-hidden rounded-lg bg-[#12141A]">
          {showImage ? (
            <img
              src={coverUrl!}
              alt={item.title}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              onError={() => setImgError(true)}
              className="h-full w-full object-cover transition-transform duration-300 ease-out group-hover:scale-[1.03]"
            />
          ) : (
            <div className="flex h-full w-full flex-col justify-between bg-gradient-to-b from-[#1A1D26] to-[#0D0F14] p-4">
              <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-zinc-500">
                {item.type}
              </span>
              <div>
                <p className="font-display text-base font-semibold leading-snug text-zinc-200 line-clamp-3">
                  {item.title}
                </p>
                {item.year && (
                  <p className="mt-1 font-mono text-xs tabular-nums text-zinc-500">
                    {item.year}
                  </p>
                )}
              </div>
            </div>
          )}

          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/85 via-black/45 to-transparent" />

          <div className="absolute inset-x-2.5 bottom-2.5 z-10">
            <span className="inline-flex w-full items-center justify-center gap-1.5 rounded-md bg-amber-500 px-3 py-1.5 text-xs font-semibold text-[#08090B] shadow-md transition-colors group-hover:bg-amber-400">
              <Play className="h-3.5 w-3.5 fill-current" />
              Watch Now
            </span>
          </div>

          {topRightLabel && (
            <span className="pointer-events-none absolute right-2 top-2 z-10 max-w-[68%] truncate rounded-md bg-black/75 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-zinc-100 backdrop-blur-sm">
              {topRightLabel}
            </span>
          )}

          {isWatched && (
            <div
              title="Watched"
              className={`absolute top-2 z-10 flex h-6 w-6 items-center justify-center rounded-full bg-amber-500 text-[#08090B] shadow-md ${
                onToggleSave ? 'left-11' : 'left-2'
              }`}
            >
              <Check className="h-3.5 w-3.5 stroke-[2.75]" />
            </div>
          )}

          {typeof progressPercent === 'number' && progressPercent > 0 && (
            <div className="absolute inset-x-0 bottom-0 z-20 h-1 bg-white/20">
              <div
                className="h-full bg-amber-500 transition-all"
                style={{ width: `${Math.min(100, Math.max(2, progressPercent))}%` }}
              />
            </div>
          )}
        </div>

        <div className="mt-2.5 min-w-0 px-0.5">
          <h3 className="truncate font-display text-[14px] font-medium leading-tight text-zinc-100 transition-colors group-hover:text-white">
            {item.title}
          </h3>
          {metaParts.length > 0 && (
            <p className="mt-1 truncate font-mono text-[11px] tabular-nums text-zinc-500">
              {metaParts.join(' · ')}
            </p>
          )}
        </div>
      </button>

      {onToggleSave && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleSave(item);
          }}
          aria-label={isSaved ? 'Remove from My List' : 'Save to My List'}
          className={`absolute left-2 top-2 z-10 flex h-8 w-8 items-center justify-center rounded-lg backdrop-blur-md transition-all ${
            isSaved
              ? 'bg-amber-500 text-[#08090B] opacity-100'
              : 'bg-black/55 text-zinc-200 opacity-0 hover:bg-black/80 hover:text-white group-hover:opacity-100 focus:opacity-100'
          }`}
        >
          {isSaved ? <BookmarkCheck className="h-4 w-4" /> : <Bookmark className="h-4 w-4" />}
        </button>
      )}
    </div>
  );
};

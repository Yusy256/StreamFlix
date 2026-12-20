import React, { useState } from 'react';
import { Bookmark, BookmarkCheck, Check, Play } from 'lucide-react';
import type { MediaItem } from '../types/media';
import { isSafeHttpsUrl } from '../services/catalog';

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
  const coverUrl = isSafeHttpsUrl(item.cover);
  const showImage = Boolean(coverUrl && !imgError);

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
    <div className="group relative flex w-full flex-col text-left">
      <button
        type="button"
        onClick={() => onSelect(item)}
        className="w-full text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/80 rounded-lg"
      >
        <div className="relative aspect-[3/4] w-full overflow-hidden rounded-lg bg-[#12141A] ring-1 ring-white/10 transition-colors duration-200 group-hover:ring-white/25">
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

          <div className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors duration-200 group-hover:bg-black/45">
            <span className="flex h-11 w-11 scale-90 items-center justify-center rounded-full bg-white/95 text-[#08090B] opacity-0 shadow-lg transition-all duration-200 group-hover:scale-100 group-hover:opacity-100">
              <Play className="ml-0.5 h-5 w-5 fill-current" />
            </span>
          </div>

          {isWatched && (
            <div
              title="Watched"
              className="absolute left-2 top-2 z-10 flex h-6 w-6 items-center justify-center rounded-full bg-amber-500 text-[#08090B] shadow-md"
            >
              <Check className="h-3.5 w-3.5 stroke-[2.75]" />
            </div>
          )}

          {typeof progressPercent === 'number' && progressPercent > 0 && (
            <div className="absolute inset-x-0 bottom-0 h-1 bg-white/20">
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
          className={`absolute right-2 top-2 z-10 flex h-8 w-8 items-center justify-center rounded-lg backdrop-blur-md transition-all ${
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

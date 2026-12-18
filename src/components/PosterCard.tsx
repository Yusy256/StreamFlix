import React, { useState } from 'react';
import { Play } from 'lucide-react';
import type { MovieBoxItem } from '../types/media';
import { isSafeHttpsUrl } from '../services/moviebox';

interface PosterCardProps {
  item: MovieBoxItem;
  onSelect: (item: MovieBoxItem) => void;
}

export const PosterCard: React.FC<PosterCardProps> = ({ item, onSelect }) => {
  const [imgError, setImgError] = useState(false);
  const coverUrl = isSafeHttpsUrl(item.cover);
  const showImage = Boolean(coverUrl && !imgError);

  const metaParts: string[] = [];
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

  return (
    <button
      type="button"
      onClick={() => onSelect(item)}
      className="group flex w-full flex-col text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/80 rounded-lg"
    >
      <div className="relative aspect-[3/4] w-full overflow-hidden rounded-lg bg-[#12141A] ring-1 ring-white/10 transition-colors duration-200 group-hover:ring-white/25">
        {showImage ? (
          <img
            src={coverUrl!}
            alt={item.title}
            loading="lazy"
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
  );
};

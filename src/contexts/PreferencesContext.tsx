import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

export type QualityPref = 'auto' | '1080' | '720' | '480' | '360';
export type SubtitleLangPref = 'en' | 'off' | 'ar' | 'es' | 'fr' | 'hi' | 'id';

export interface UserPreferences {
  autoPlayNext: boolean;
  defaultPlaybackSpeed: number;
  defaultQuality: QualityPref;
  defaultSubtitleLang: SubtitleLangPref;
  autoScrollHero: boolean;
  ambientGlow: boolean;
}

export interface WatchHistoryEntry {
  subjectId: string;
  title: string;
  type: 'Movie' | 'Series';
  subjectType: 1 | 2;
  season: number;
  episode: number;
  cover: string | null;
  detailPath: string | null;
  year: string | null;
  imdbRating: string | null;
  completed: boolean;
  watchedAt: number;
}

const DEFAULT_PREFERENCES: UserPreferences = {
  autoPlayNext: true,
  defaultPlaybackSpeed: 1,
  defaultQuality: 'auto',
  defaultSubtitleLang: 'en',
  autoScrollHero: true,
  ambientGlow: true,
};

const PREFS_STORAGE_KEY = 'moviebox_user_prefs_v1';
const RECENT_SEARCHES_KEY = 'moviebox_recent_searches_v1';
const WATCH_HISTORY_KEY = 'moviebox_watch_history_v1';
const WATCHED_EPISODES_KEY = 'moviebox_watched_episodes_v1';
const MAX_RECENT_SEARCHES = 8;
const MAX_WATCH_HISTORY = 50;

interface PreferencesContextValue {
  prefs: UserPreferences;
  updatePref: <K extends keyof UserPreferences>(key: K, value: UserPreferences[K]) => void;
  resetPrefs: () => void;
  recentSearches: string[];
  addRecentSearch: (query: string) => void;
  removeRecentSearch: (query: string) => void;
  clearRecentSearches: () => void;
  watchHistory: WatchHistoryEntry[];
  recordHistoryItem: (entry: Omit<WatchHistoryEntry, 'watchedAt'>) => void;
  removeHistoryItem: (subjectId: string) => void;
  clearWatchHistory: () => void;
  watchedEpisodes: Record<string, string[]>;
  isEpisodeWatched: (subjectId: string, season: number, episode: number) => boolean;
  markEpisodeWatched: (subjectId: string, season: number, episode: number) => void;
  toggleEpisodeWatched: (subjectId: string, season: number, episode: number) => void;
  getWatchedCountForSeries: (subjectId: string) => number;
}

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

function loadPrefs(): UserPreferences {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<UserPreferences>;
    return {
      autoPlayNext:
        typeof parsed.autoPlayNext === 'boolean'
          ? parsed.autoPlayNext
          : DEFAULT_PREFERENCES.autoPlayNext,
      defaultPlaybackSpeed:
        typeof parsed.defaultPlaybackSpeed === 'number' &&
        [0.75, 1, 1.25, 1.5, 2].includes(parsed.defaultPlaybackSpeed)
          ? parsed.defaultPlaybackSpeed
          : DEFAULT_PREFERENCES.defaultPlaybackSpeed,
      defaultQuality:
        parsed.defaultQuality &&
        ['auto', '1080', '720', '480', '360'].includes(parsed.defaultQuality)
          ? parsed.defaultQuality
          : DEFAULT_PREFERENCES.defaultQuality,
      defaultSubtitleLang:
        parsed.defaultSubtitleLang &&
        ['en', 'off', 'ar', 'es', 'fr', 'hi', 'id'].includes(parsed.defaultSubtitleLang)
          ? parsed.defaultSubtitleLang
          : DEFAULT_PREFERENCES.defaultSubtitleLang,
      autoScrollHero:
        typeof parsed.autoScrollHero === 'boolean'
          ? parsed.autoScrollHero
          : DEFAULT_PREFERENCES.autoScrollHero,
      ambientGlow:
        typeof parsed.ambientGlow === 'boolean'
          ? parsed.ambientGlow
          : DEFAULT_PREFERENCES.ambientGlow,
    };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

function loadRecentSearches(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_SEARCHES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .slice(0, MAX_RECENT_SEARCHES);
  } catch {
    return [];
  }
}

function loadWatchHistory(): WatchHistoryEntry[] {
  try {
    const raw = localStorage.getItem(WATCH_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is WatchHistoryEntry =>
          Boolean(
            item &&
              typeof item === 'object' &&
              typeof item.subjectId === 'string' &&
              typeof item.title === 'string'
          )
      )
      .slice(0, MAX_WATCH_HISTORY);
  } catch {
    return [];
  }
}

function loadWatchedEpisodes(): Record<string, string[]> {
  try {
    const raw = localStorage.getItem(WATCHED_EPISODES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string[]> = {};
    for (const [sid, list] of Object.entries(parsed)) {
      if (Array.isArray(list)) {
        out[sid] = list.filter((k): k is string => typeof k === 'string');
      }
    }
    return out;
  } catch {
    return {};
  }
}

export const PreferencesProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [prefs, setPrefs] = useState<UserPreferences>(() => loadPrefs());
  const [recentSearches, setRecentSearches] = useState<string[]>(() => loadRecentSearches());
  const [watchHistory, setWatchHistory] = useState<WatchHistoryEntry[]>(() => loadWatchHistory());
  const [watchedEpisodes, setWatchedEpisodes] = useState<Record<string, string[]>>(() =>
    loadWatchedEpisodes()
  );

  useEffect(() => {
    try {
      localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // Ignore storage quota errors
    }
  }, [prefs]);

  useEffect(() => {
    try {
      localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(recentSearches));
    } catch {
      // Ignore storage quota errors
    }
  }, [recentSearches]);

  useEffect(() => {
    try {
      localStorage.setItem(WATCH_HISTORY_KEY, JSON.stringify(watchHistory));
    } catch {
      // Ignore storage quota errors
    }
  }, [watchHistory]);

  useEffect(() => {
    try {
      localStorage.setItem(WATCHED_EPISODES_KEY, JSON.stringify(watchedEpisodes));
    } catch {
      // Ignore storage quota errors
    }
  }, [watchedEpisodes]);

  const updatePref = useCallback(
    <K extends keyof UserPreferences>(key: K, value: UserPreferences[K]) => {
      setPrefs((prev) => ({ ...prev, [key]: value }));
    },
    []
  );

  const resetPrefs = useCallback(() => {
    setPrefs(DEFAULT_PREFERENCES);
  }, []);

  const addRecentSearch = useCallback((rawQuery: string) => {
    const cleaned = rawQuery.trim();
    if (cleaned.length < 2) return;
    setRecentSearches((prev) => {
      const filtered = prev.filter((item) => item.toLowerCase() !== cleaned.toLowerCase());
      return [cleaned, ...filtered].slice(0, MAX_RECENT_SEARCHES);
    });
  }, []);

  const removeRecentSearch = useCallback((query: string) => {
    setRecentSearches((prev) =>
      prev.filter((item) => item.toLowerCase() !== query.toLowerCase())
    );
  }, []);

  const clearRecentSearches = useCallback(() => {
    setRecentSearches([]);
  }, []);

  const recordHistoryItem = useCallback((entry: Omit<WatchHistoryEntry, 'watchedAt'>) => {
    if (!entry.subjectId) return;
    setWatchHistory((prev) => {
      const existing = prev.find((item) => item.subjectId === entry.subjectId);
      const next: WatchHistoryEntry = {
        ...entry,
        cover: entry.cover || existing?.cover || null,
        detailPath: entry.detailPath || existing?.detailPath || null,
        year: entry.year || existing?.year || null,
        imdbRating: entry.imdbRating || existing?.imdbRating || null,
        completed: entry.completed || Boolean(existing?.completed && entry.subjectType === 1),
        watchedAt: Date.now(),
      };
      const rest = prev.filter((item) => item.subjectId !== entry.subjectId);
      return [next, ...rest].slice(0, MAX_WATCH_HISTORY);
    });
  }, []);

  const removeHistoryItem = useCallback((subjectId: string) => {
    setWatchHistory((prev) => prev.filter((item) => item.subjectId !== subjectId));
  }, []);

  const clearWatchHistory = useCallback(() => {
    setWatchHistory([]);
    setWatchedEpisodes({});
  }, []);

  const isEpisodeWatched = useCallback(
    (subjectId: string, season: number, episode: number) => {
      const list = watchedEpisodes[subjectId];
      return Boolean(list && list.includes(`${season}:${episode}`));
    },
    [watchedEpisodes]
  );

  const markEpisodeWatched = useCallback((subjectId: string, season: number, episode: number) => {
    if (!subjectId || season < 1 || episode < 1) return;
    const key = `${season}:${episode}`;
    setWatchedEpisodes((prev) => {
      const existing = prev[subjectId] || [];
      if (existing.includes(key)) return prev;
      return {
        ...prev,
        [subjectId]: [...existing, key],
      };
    });
  }, []);

  const toggleEpisodeWatched = useCallback((subjectId: string, season: number, episode: number) => {
    if (!subjectId || season < 1 || episode < 1) return;
    const key = `${season}:${episode}`;
    setWatchedEpisodes((prev) => {
      const existing = prev[subjectId] || [];
      const next = existing.includes(key)
        ? existing.filter((k) => k !== key)
        : [...existing, key];
      return { ...prev, [subjectId]: next };
    });
  }, []);

  const getWatchedCountForSeries = useCallback(
    (subjectId: string) => watchedEpisodes[subjectId]?.length ?? 0,
    [watchedEpisodes]
  );

  const value = useMemo<PreferencesContextValue>(
    () => ({
      prefs,
      updatePref,
      resetPrefs,
      recentSearches,
      addRecentSearch,
      removeRecentSearch,
      clearRecentSearches,
      watchHistory,
      recordHistoryItem,
      removeHistoryItem,
      clearWatchHistory,
      watchedEpisodes,
      isEpisodeWatched,
      markEpisodeWatched,
      toggleEpisodeWatched,
      getWatchedCountForSeries,
    }),
    [
      prefs,
      updatePref,
      resetPrefs,
      recentSearches,
      addRecentSearch,
      removeRecentSearch,
      clearRecentSearches,
      watchHistory,
      recordHistoryItem,
      removeHistoryItem,
      clearWatchHistory,
      watchedEpisodes,
      isEpisodeWatched,
      markEpisodeWatched,
      toggleEpisodeWatched,
      getWatchedCountForSeries,
    ]
  );

  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
};

export function usePreferences(): PreferencesContextValue {
  const ctx = useContext(PreferencesContext);
  if (!ctx) {
    throw new Error('usePreferences must be used within PreferencesProvider');
  }
  return ctx;
}

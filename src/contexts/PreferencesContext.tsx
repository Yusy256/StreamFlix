import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

export type QualityPref = 'auto' | '1080' | '720' | '480' | '360';
export type SubtitleLangPref = 'en' | 'off' | 'ar' | 'es' | 'fr' | 'hi' | 'id';

export interface UserPreferences {
  autoPlayNext: boolean;
  defaultPlaybackSpeed: number;
  defaultQuality: QualityPref;
  defaultSubtitleLang: SubtitleLangPref;
  autoScrollHero: boolean;
}

const DEFAULT_PREFERENCES: UserPreferences = {
  autoPlayNext: true,
  defaultPlaybackSpeed: 1,
  defaultQuality: 'auto',
  defaultSubtitleLang: 'en',
  autoScrollHero: true,
};

const PREFS_STORAGE_KEY = 'moviebox_user_prefs_v1';
const RECENT_SEARCHES_KEY = 'moviebox_recent_searches_v1';
const MAX_RECENT_SEARCHES = 8;

interface PreferencesContextValue {
  prefs: UserPreferences;
  updatePref: <K extends keyof UserPreferences>(key: K, value: UserPreferences[K]) => void;
  resetPrefs: () => void;
  recentSearches: string[];
  addRecentSearch: (query: string) => void;
  removeRecentSearch: (query: string) => void;
  clearRecentSearches: () => void;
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

export const PreferencesProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [prefs, setPrefs] = useState<UserPreferences>(() => loadPrefs());
  const [recentSearches, setRecentSearches] = useState<string[]>(() => loadRecentSearches());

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

  const value = useMemo<PreferencesContextValue>(
    () => ({
      prefs,
      updatePref,
      resetPrefs,
      recentSearches,
      addRecentSearch,
      removeRecentSearch,
      clearRecentSearches,
    }),
    [prefs, updatePref, resetPrefs, recentSearches, addRecentSearch, removeRecentSearch, clearRecentSearches]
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

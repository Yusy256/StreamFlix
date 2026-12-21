import React, { useEffect } from 'react';
import {
  Bookmark,
  LogIn,
  LogOut,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { useFirebase } from '../contexts/FirebaseContext';
import {
  usePreferences,
  type QualityPref,
  type SubtitleLangPref,
} from '../contexts/PreferencesContext';

interface ProfileSettingsModalProps {
  open: boolean;
  onClose: () => void;
  onOpenMyList: () => void;
}

const QUALITY_OPTIONS: Array<{ value: QualityPref; label: string }> = [
  { value: 'auto', label: 'Highest available (Auto)' },
  { value: '1080', label: '1080p Full HD' },
  { value: '720', label: '720p HD' },
  { value: '480', label: '480p SD' },
  { value: '360', label: '360p Data Saver' },
];

const SUBTITLE_OPTIONS: Array<{ value: SubtitleLangPref; label: string }> = [
  { value: 'en', label: 'English' },
  { value: 'off', label: 'Off by default' },
  { value: 'ar', label: 'Arabic' },
  { value: 'es', label: 'Spanish' },
  { value: 'fr', label: 'French' },
  { value: 'hi', label: 'Hindi' },
  { value: 'id', label: 'Indonesian' },
];

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 2];

export const ProfileSettingsModal: React.FC<ProfileSettingsModalProps> = ({
  open,
  onClose,
  onOpenMyList,
}) => {
  const { user, authBusy, signInWithGoogle, signOutUser, watchlist, watchProgress } = useFirebase();
  const {
    prefs,
    updatePref,
    resetPrefs,
    recentSearches,
    clearRecentSearches,
    watchHistory,
    clearWatchHistory,
  } = usePreferences();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const activeContinueCount = watchProgress.filter((p) => !p.completed).length;
  const userInitial = (user?.displayName || user?.email || 'M').slice(0, 1).toUpperCase();

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-settings-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-white/10 bg-[#0F1218] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.08] px-6 py-4">
          <h2
            id="profile-settings-title"
            className="text-lg font-semibold tracking-tight text-white"
          >
            Profile Settings
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close profile settings"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[80vh] overflow-y-auto px-6 py-5 space-y-6">
          {/* Account Section */}
          <section className="flex items-center justify-between gap-4 border-b border-white/[0.07] pb-5">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-amber-500/20 text-base font-bold text-amber-300 ring-1 ring-amber-500/40">
                {userInitial}
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-white">
                  {user ? user.displayName || 'Google Account' : 'Guest'}
                </p>
                <p className="truncate text-xs text-zinc-400">
                  {user?.email || 'Sign in to sync your list and progress across devices'}
                </p>
              </div>
            </div>

            {user ? (
              <button
                type="button"
                disabled={authBusy}
                onClick={() => {
                  void signOutUser();
                  onClose();
                }}
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/12 bg-white/[0.04] px-3 py-2 text-xs font-medium text-zinc-200 transition-colors hover:border-white/25 hover:text-white disabled:opacity-50"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign out
              </button>
            ) : (
              <button
                type="button"
                disabled={authBusy}
                onClick={() => void signInWithGoogle()}
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-semibold text-[#060709] transition-colors hover:bg-amber-400 disabled:opacity-50"
              >
                <LogIn className="h-3.5 w-3.5" />
                Sign in
              </button>
            )}
          </section>

          {/* Synced Library Summary */}
          {user && (
            <section className="flex items-center justify-between gap-4 border-b border-white/[0.07] pb-5">
              <div className="flex items-center gap-6 text-sm">
                <div>
                  <span className="font-mono text-base font-semibold tabular-nums text-white">
                    {watchlist.length}
                  </span>
                  <span className="ml-1.5 text-xs text-zinc-400">Saved titles</span>
                </div>
                <div>
                  <span className="font-mono text-base font-semibold tabular-nums text-white">
                    {activeContinueCount}
                  </span>
                  <span className="ml-1.5 text-xs text-zinc-400">In progress</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenMyList();
                }}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-400 hover:text-amber-300"
              >
                <Bookmark className="h-3.5 w-3.5" />
                Open My List
              </button>
            </section>
          )}

          {/* Playback Preferences */}
          <section className="space-y-4">
            <h3 className="text-xs font-semibold text-zinc-400">Playback Preferences</h3>

            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-zinc-100">Default Video Quality</p>
                <p className="text-xs text-zinc-500">Picked automatically when a title loads</p>
              </div>
              <select
                value={prefs.defaultQuality}
                onChange={(e) => updatePref('defaultQuality', e.target.value as QualityPref)}
                className="rounded-lg border border-white/12 bg-[#161A23] px-3 py-1.5 text-xs text-zinc-100 focus:border-amber-500 focus:outline-none"
              >
                {QUALITY_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-zinc-100">Default Subtitles</p>
                <p className="text-xs text-zinc-500">Preferred caption language</p>
              </div>
              <select
                value={prefs.defaultSubtitleLang}
                onChange={(e) =>
                  updatePref('defaultSubtitleLang', e.target.value as SubtitleLangPref)
                }
                className="rounded-lg border border-white/12 bg-[#161A23] px-3 py-1.5 text-xs text-zinc-100 focus:border-amber-500 focus:outline-none"
              >
                {SUBTITLE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-zinc-100">Default Playback Speed</p>
                <p className="text-xs text-zinc-500">Applied when starting playback</p>
              </div>
              <select
                value={prefs.defaultPlaybackSpeed}
                onChange={(e) => updatePref('defaultPlaybackSpeed', Number(e.target.value))}
                className="rounded-lg border border-white/12 bg-[#161A23] px-3 py-1.5 text-xs font-mono tabular-nums text-zinc-100 focus:border-amber-500 focus:outline-none"
              >
                {SPEED_OPTIONS.map((s) => (
                  <option key={s} value={s}>
                    {s}x
                  </option>
                ))}
              </select>
            </div>

            <label className="flex cursor-pointer items-center justify-between gap-4 pt-1">
              <div>
                <p className="text-sm font-medium text-zinc-100">Auto-play Next Episode</p>
                <p className="text-xs text-zinc-500">Automatically advance after countdown on TV series</p>
              </div>
              <input
                type="checkbox"
                checked={prefs.autoPlayNext}
                onChange={(e) => updatePref('autoPlayNext', e.target.checked)}
                className="h-4 w-4 rounded accent-amber-500"
              />
            </label>
          </section>

          {/* Home & Search Preferences */}
          <section className="space-y-4 border-t border-white/[0.07] pt-5">
            <h3 className="text-xs font-semibold text-zinc-400">Home &amp; Search</h3>

            <label className="flex cursor-pointer items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-zinc-100">Auto-scroll Featured Carousel</p>
                <p className="text-xs text-zinc-500">Rotate top spotlight titles automatically on Home</p>
              </div>
              <input
                type="checkbox"
                checked={prefs.autoScrollHero}
                onChange={(e) => updatePref('autoScrollHero', e.target.checked)}
                className="h-4 w-4 rounded accent-amber-500"
              />
            </label>

            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-zinc-100">Recent Search History</p>
                <p className="text-xs text-zinc-500">
                  {recentSearches.length}{' '}
                  {recentSearches.length === 1 ? 'query' : 'queries'} saved on this device
                </p>
              </div>
              <button
                type="button"
                disabled={recentSearches.length === 0}
                onClick={clearRecentSearches}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/25 hover:text-white disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear searches
              </button>
            </div>

            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-zinc-100">Watch History &amp; Episode Checks</p>
                <p className="text-xs text-zinc-500">
                  {watchHistory.length}{' '}
                  {watchHistory.length === 1 ? 'title' : 'titles'} recorded on this device
                </p>
              </div>
              <button
                type="button"
                disabled={watchHistory.length === 0}
                onClick={clearWatchHistory}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/25 hover:text-white disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear history
              </button>
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-white/[0.08] bg-[#0B0D12] px-6 py-3.5">
          <button
            type="button"
            onClick={resetPrefs}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-400 transition-colors hover:text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset defaults
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-[#060709] transition-colors hover:bg-amber-400"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};

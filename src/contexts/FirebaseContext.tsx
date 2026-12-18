import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import {
  addToWatchlist,
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  removeFromWatchlist,
  removeWatchProgress,
  saveWatchProgress,
  type WatchlistRecord,
  type WatchProgressRecord,
} from '../lib/firebase';
import type { MovieBoxItem } from '../types/media';

interface FirebaseContextValue {
  user: User | null;
  authReady: boolean;
  authBusy: boolean;
  authError: string | null;
  watchlist: WatchlistRecord[];
  watchProgress: WatchProgressRecord[];
  watchlistIds: Set<string>;
  getProgressFor: (subjectId: string) => WatchProgressRecord | null;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  toggleWatchlist: (item: MovieBoxItem) => Promise<void>;
  recordProgress: (params: {
    subjectId: string;
    title: string;
    subjectType: number;
    season: number;
    episode: number;
    positionSec: number;
    durationSec: number;
    cover?: string | null;
    detailPath?: string | null;
    year?: string | null;
    imdbRating?: string | null;
  }) => Promise<void>;
  deleteProgress: (subjectId: string) => Promise<void>;
}

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

export const FirebaseProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [watchlist, setWatchlist] = useState<WatchlistRecord[]>([]);
  const [watchProgress, setWatchProgress] = useState<WatchProgressRecord[]>([]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setWatchlist([]);
        setWatchProgress([]);
      }
    });
    return unsub;
  }, []);

  const uid = user?.uid ?? null;

  useEffect(() => {
    if (!authReady || !uid) return;

    const watchlistPath = `users/${uid}/watchlist`;
    const wlQuery = query(
      collection(db, watchlistPath),
      where('ownerId', '==', uid),
      limit(60)
    );
    const unsubWatchlist = onSnapshot(
      wlQuery,
      (snap) => {
        const items = snap.docs
          .map((d) => d.data() as WatchlistRecord)
          .sort((a, b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0));
        setWatchlist(items);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, watchlistPath);
        } catch (wrapped) {
          setAuthError(
            wrapped instanceof Error && !wrapped.message.startsWith('{')
              ? wrapped.message
              : 'Unable to sync My List right now.'
          );
        }
      }
    );

    const progressPath = `users/${uid}/watchProgress`;
    const progQuery = query(
      collection(db, progressPath),
      where('ownerId', '==', uid),
      limit(40)
    );
    const unsubProgress = onSnapshot(
      progQuery,
      (snap) => {
        const items = snap.docs
          .map((d) => d.data() as WatchProgressRecord)
          .sort((a, b) => (b.updatedAt?.seconds ?? 0) - (a.updatedAt?.seconds ?? 0));
        setWatchProgress(items);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, progressPath);
        } catch (wrapped) {
          setAuthError(
            wrapped instanceof Error && !wrapped.message.startsWith('{')
              ? wrapped.message
              : 'Unable to sync Continue Watching right now.'
          );
        }
      }
    );

    return () => {
      unsubWatchlist();
      unsubProgress();
    };
  }, [authReady, uid]);

  const signInWithGoogle = useCallback(async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code !== 'auth/popup-closed-by-user') {
        setAuthError(err instanceof Error ? err.message : 'Sign-in failed.');
      }
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const signOutUser = useCallback(async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signOut(auth);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-out failed.');
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const watchlistIds = useMemo(
    () => new Set(watchlist.map((item) => item.subjectId)),
    [watchlist]
  );

  const toggleWatchlist = useCallback(
    async (item: MovieBoxItem) => {
      if (!uid) {
        await signInWithGoogle();
        return;
      }
      if (watchlistIds.has(item.subject_id)) {
        await removeFromWatchlist(uid, item.subject_id);
      } else {
        await addToWatchlist(uid, item);
      }
    },
    [uid, watchlistIds, signInWithGoogle]
  );

  const recordProgress = useCallback(
    async (params: {
      subjectId: string;
      title: string;
      subjectType: number;
      season: number;
      episode: number;
      positionSec: number;
      durationSec: number;
      cover?: string | null;
      detailPath?: string | null;
      year?: string | null;
      imdbRating?: string | null;
    }) => {
      if (!uid) return;
      const existing = watchProgress.find((p) => p.subjectId === params.subjectId);
      try {
        await saveWatchProgress({
          uid,
          ...params,
          isNew: !existing,
        });
      } catch {
        // Already logged inside handleFirestoreError
      }
    },
    [uid, watchProgress]
  );

  const deleteProgress = useCallback(
    async (subjectId: string) => {
      if (!uid) return;
      await removeWatchProgress(uid, subjectId);
    },
    [uid]
  );

  const getProgressFor = useCallback(
    (subjectId: string) => watchProgress.find((p) => p.subjectId === subjectId) ?? null,
    [watchProgress]
  );

  const value = useMemo<FirebaseContextValue>(
    () => ({
      user,
      authReady,
      authBusy,
      authError,
      watchlist,
      watchProgress,
      watchlistIds,
      getProgressFor,
      signInWithGoogle,
      signOutUser,
      toggleWatchlist,
      recordProgress,
      deleteProgress,
    }),
    [
      user,
      authReady,
      authBusy,
      authError,
      watchlist,
      watchProgress,
      watchlistIds,
      getProgressFor,
      signInWithGoogle,
      signOutUser,
      toggleWatchlist,
      recordProgress,
      deleteProgress,
    ]
  );

  return <FirebaseContext.Provider value={value}>{children}</FirebaseContext.Provider>;
};

export function useFirebase(): FirebaseContextValue {
  const ctx = useContext(FirebaseContext);
  if (!ctx) throw new Error('useFirebase must be used inside FirebaseProvider');
  return ctx;
}

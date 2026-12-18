import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  deleteDoc,
  doc,
  getDocFromServer,
  getFirestore,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { MovieBoxItem } from '../types/media';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export interface WatchProgressRecord {
  ownerId: string;
  subjectId: string;
  title: string;
  type: 'Movie' | 'Series';
  subjectType: 1 | 2;
  season: number;
  episode: number;
  positionSec: number;
  durationSec: number;
  completed: boolean;
  cover: string;
  detailPath: string;
  year: string;
  imdbRating: string;
  updatedAt?: { seconds: number; nanoseconds: number } | null;
}

export interface WatchlistRecord {
  ownerId: string;
  subjectId: string;
  title: string;
  type: 'Movie' | 'Series';
  subjectType: 1 | 2;
  cover: string;
  detailPath: string;
  year: string;
  imdbRating: string;
  genre: string;
  country: string;
  createdAt?: { seconds: number; nanoseconds: number } | null;
}

function sanitizeHttps(raw: string | null | undefined): string {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  return trimmed.startsWith('https://') && trimmed.length <= 500 ? trimmed : '';
}

function sanitizeStr(raw: string | null | undefined, maxLen: number): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw.trim().slice(0, maxLen);
}

function isNumericId(raw: string): boolean {
  return /^\d{5,30}$/.test(raw);
}

export async function saveWatchProgress(params: {
  uid: string;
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
  isNew?: boolean;
}): Promise<void> {
  if (!isNumericId(params.subjectId)) return;
  const path = `users/${params.uid}/watchProgress/${params.subjectId}`;
  const isSeries = params.subjectType === 2;
  const safeDuration = Number.isFinite(params.durationSec)
    ? Math.max(0, Math.min(86400, Math.round(params.durationSec * 10) / 10))
    : 0;
  const safePos = Number.isFinite(params.positionSec)
    ? Math.max(0, Math.min(86400, Math.round(params.positionSec * 10) / 10))
    : 0;
  const completed = safeDuration > 0 && safePos / safeDuration >= 0.95;

  const payload = {
    ownerId: params.uid,
    subjectId: params.subjectId,
    title: sanitizeStr(params.title, 200) || 'Untitled',
    type: isSeries ? 'Series' : 'Movie',
    subjectType: isSeries ? 2 : 1,
    season: isSeries ? Math.max(1, Math.min(200, Math.floor(params.season))) : 0,
    episode: isSeries ? Math.max(1, Math.min(5000, Math.floor(params.episode))) : 0,
    positionSec: safePos,
    durationSec: safeDuration,
    completed,
    cover: sanitizeHttps(params.cover),
    detailPath: sanitizeStr(params.detailPath, 200),
    year: sanitizeStr(params.year, 10),
    imdbRating: sanitizeStr(params.imdbRating, 10),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'users', params.uid, 'watchProgress', params.subjectId), payload);
  } catch (error) {
    handleFirestoreError(error, params.isNew ? OperationType.CREATE : OperationType.WRITE, path);
  }
}

export async function removeWatchProgress(uid: string, subjectId: string): Promise<void> {
  if (!isNumericId(subjectId)) return;
  const path = `users/${uid}/watchProgress/${subjectId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'watchProgress', subjectId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function addToWatchlist(uid: string, item: MovieBoxItem): Promise<void> {
  if (!isNumericId(item.subject_id)) return;
  const path = `users/${uid}/watchlist/${item.subject_id}`;
  const isSeries = item.subject_type === 2 || item.type === 'Series';

  const payload = {
    ownerId: uid,
    subjectId: item.subject_id,
    title: sanitizeStr(item.title, 200) || 'Untitled',
    type: isSeries ? 'Series' : 'Movie',
    subjectType: isSeries ? 2 : 1,
    cover: sanitizeHttps(item.cover),
    detailPath: sanitizeStr(item.detail_path, 200),
    year: sanitizeStr(item.year, 10),
    imdbRating: sanitizeStr(item.imdb_rating, 10),
    genre: sanitizeStr(item.genre, 120),
    country: sanitizeStr(item.country, 80),
    createdAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'users', uid, 'watchlist', item.subject_id), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function removeFromWatchlist(uid: string, subjectId: string): Promise<void> {
  if (!isNumericId(subjectId)) return;
  const path = `users/${uid}/watchlist/${subjectId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'watchlist', subjectId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

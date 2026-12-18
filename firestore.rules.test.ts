/**
 * Security Rules Verification Spec for MovieBox Cloud Sync
 * Maps the 12 "Dirty Dozen" payloads from security_spec.md to expected rule rejections.
 * Run against the Firebase Emulator Suite when configured with @firebase/rules-unit-testing.
 */

export const DIRTY_DOZEN_CASES = [
  { id: 1, name: 'Cross-user get on watchlist', expect: 'PERMISSION_DENIED' },
  { id: 2, name: 'Cross-user list on watchProgress', expect: 'PERMISSION_DENIED' },
  { id: 3, name: 'Unauthenticated create on watchlist', expect: 'PERMISSION_DENIED' },
  { id: 4, name: 'Unverified email create on watchlist', expect: 'PERMISSION_DENIED' },
  { id: 5, name: 'Owner UID spoofing (ownerId !== auth.uid)', expect: 'PERMISSION_DENIED' },
  { id: 6, name: 'Shadow field injection (isAdmin: true)', expect: 'PERMISSION_DENIED' },
  { id: 7, name: 'ID poisoning (non-numeric or >30 chars)', expect: 'PERMISSION_DENIED' },
  { id: 8, name: 'Type poisoning on positionSec (string / negative)', expect: 'PERMISSION_DENIED' },
  { id: 9, name: 'Unsafe cover URL scheme (javascript: / http:)', expect: 'PERMISSION_DENIED' },
  { id: 10, name: 'Forged updatedAt timestamp != request.time', expect: 'PERMISSION_DENIED' },
  { id: 11, name: 'Immutable field mutation (createdAt / subjectId)', expect: 'PERMISSION_DENIED' },
  { id: 12, name: 'Oversized title string (>200 chars)', expect: 'PERMISSION_DENIED' },
] as const;

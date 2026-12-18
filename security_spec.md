# Security Specification — MovieBox Cloud Sync

## Data Invariants
1. **Strict Ownership**: Every document under `/users/{userId}/watchProgress/{itemKey}` and `/users/{userId}/watchlist/{subjectId}` may only be read, listed, created, updated, or deleted by the verified authenticated user whose `request.auth.uid == userId`.
2. **Identity Integrity**: `ownerId` inside every document must strictly equal `request.auth.uid` and `userId` path wildcard, and is immutable on update.
3. **No PII Stored**: No `email`, `phone`, or `address` fields are written to Firestore. Authentication metadata stays solely inside Firebase Auth.
4. **Key Matching**: `subjectId` must match the document ID path wildcard (`itemKey` / `subjectId`) and consist solely of 5–30 ASCII digits.
5. **Bounded Types & Sizes**: Every string, number, boolean, enum, and HTTPS URL prefix is strictly bounded and validated on both `create` and `update`. No extra/shadow fields are allowed (`hasAll` + `hasOnly` on create; `affectedKeys().hasOnly(...)` on update).
6. **Temporal Integrity**: `createdAt` (watchlist) and `updatedAt` (watchProgress) must strictly equal `request.time`.

## The "Dirty Dozen" Malicious Payloads (All Must Return PERMISSION_DENIED)
1. **Cross-user read**: User B attempts `get` on `/users/userA/watchlist/8906247916759695608`.
2. **Cross-user list**: User B attempts `list` on `/users/userA/watchProgress`.
3. **Unauthenticated write**: Signed-out caller attempts `create` on `/users/userA/watchlist/8906247916759695608`.
4. **Unverified email write**: Signed-in user with `email_verified: false` attempts `create` on their own watchlist.
5. **Owner spoofing**: User A creates `/users/userA/watchlist/8906247916759695608` with `ownerId: "userB"`.
6. **Shadow field injection**: User A creates a `watchlist` doc containing an extra ghost field `isAdmin: true`.
7. **ID poisoning**: User A creates `/users/userA/watchlist/invalid!!id` (or a 200-char ID).
8. **Type poisoning on update**: User A updates `watchProgress.positionSec` to `"9999"` (string) or `-50` (negative number).
9. **Cover scheme spoofing**: User A sets `cover: "javascript:alert(1)"` or `"http://insecure.example/a.jpg"`.
10. **Forged timestamp**: User A sets `updatedAt: Timestamp.fromMillis(0)` instead of `serverTimestamp()`.
11. **Immutable field mutation**: User A updates `watchlist.createdAt` or `watchProgress.subjectId`.
12. **Oversized string DoS**: User A writes a 5,000-character `title` string into `watchProgress`.

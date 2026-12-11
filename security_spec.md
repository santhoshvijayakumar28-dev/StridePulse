# StridePulse Firestore Security Specification

## 1. Data Invariants
1. **Strict Owner Isolation**: Every user profile (`/users/{userId}`) and subcollection (`activities`, `trainingPlans`, `meals`, `recoveryLogs`, `coachMessages`, `memoryChunks`) is strictly readable and writable ONLY by the authenticated, email-verified user whose `request.auth.uid == userId`.
2. **Master Gate Relational Sync**: Subcollection writes require the parent `/users/{userId}` document to exist via `exists(...)`.
3. **Zero Shadow Fields**: Every create enforces `hasAll([...]) && hasOnly([...])`; every update enforces `isValid[Entity](incoming())` AND `affectedKeys().hasOnly([...])`.
4. **Immutable Ownership & Temporal Integrity**: `uid`/`userId` and `createdAt` can never be altered after creation; `createdAt` and `updatedAt` must equal `request.time`.
5. **Bounded Volumes**: Every string enforces explicit `.size()` bounds; every array enforces `.size() <= MAX` plus first-element type validation (including vector `embedding.size() <= 1024` with numeric elements); document IDs must match `^[a-zA-Z0-9_\-]+$`.
6. **Zero Client Query Delegation**: Every `allow list` verifies `isVerifiedOwner(userId) && resource.data.userId == request.auth.uid`.

## 2. Dirty Dozen Adversarial Payloads (Must All Return PERMISSION_DENIED)
1. **Cross-User Profile Read**: User B attempts `get(/users/userA)` -> DENIED.
2. **Unverified Email Write**: Authenticated user with `email_verified: false` creates `/users/uid` -> DENIED.
3. **Shadow Field Injection**: Create profile or memoryChunk with extra key `isAdmin: true` -> DENIED by `hasOnly`.
4. **Owner Spoofing**: User A creates `/users/userA/activities/act1` or `/users/userA/memoryChunks/c1` with `userId: "userB"` -> DENIED.
5. **Backdated Timestamp Forgery**: Create activity or memoryChunk with client-forged `createdAt != request.time` -> DENIED.
6. **Immutable Field Mutation**: Update training plan changing `userId` or `createdAt`, or attempt update on immutable `memoryChunks` -> DENIED.
7. **ID Poisoning**: Create activity or memoryChunk with 200-char or invalid-character ID `act/../admin` -> DENIED by `isValidId`.
8. **Denial-of-Wallet String Overflow**: Create activity with 10KB `notes` or memoryChunk with 5KB `content` -> DENIED by size guards (`notes <= 600`, `content <= 1500`).
9. **Unbounded Vector / Route Array Overflow**: Create memoryChunk with 4096-dim `embedding` or activity with 500 `routePoints` -> DENIED by `embedding.size() <= 1024` / `routePoints.size() <= 150`.
10. **Array Element Type Poisoning**: Create memoryChunk with `embedding: ["not-a-number"]` or recovery log with `soreAreas: [12345]` -> DENIED by first-element type checks.
11. **Orphan Subcollection Write**: Create meal or memoryChunk under `/users/userA/...` when `/users/userA` does not exist -> DENIED by Master Gate `exists(...)`.
12. **Cross-User Subcollection List**: User B runs `list(/users/userA/memoryChunks)` -> DENIED by `isVerifiedOwner(userId) && resource.data.userId == request.auth.uid`.

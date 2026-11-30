# DISCIPLINEX AI — Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Strict Tenant Isolation**: Every document in `/users/{userId}` and its subcollections (`/tasks`, `/completions`, `/dailyActivity`, `/coachMessages`) belongs strictly to `userId == request.auth.uid`. No user can read, list, create, update, or delete another user's documents.
2. **Verified Email Requirement**: Standard authenticated writes require `request.auth.token.email_verified == true`.
3. **Parent Ownership Master Gate**: Subcollection creates and updates verify the parent `/users/{userId}` document exists via `exists(...)`.
4. **Immutable Ownership & Timestamps**: `uid` / `userId` and `createdAt` cannot be modified after creation. All `createdAt` and `updatedAt` fields must equal `request.time`.
5. **Bounded Arrays & Strings**: `daysOfWeek` is bounded (`size() >= 1 && size() <= 7`), `title <= 100`, `description <= 400`, `reason <= 300`, `content <= 4000`, and all document IDs match `^[a-zA-Z0-9_\-]+$` (`<= 128` chars).
6. **No Shadow Fields**: `keys().hasAll(...)` and `keys().hasOnly(...)` on create, and `affectedKeys().hasOnly(...)` on action-based updates.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Cross-Tenant Read**: User B attempts `get(/users/userA/tasks/task1)` -> DENIED.
2. **Cross-Tenant List**: User B attempts `list(/users/userA/completions)` -> DENIED.
3. **UID Spoofing on Create**: User A tries creating `/users/userA/tasks/t1` with `userId: "userB"` -> DENIED.
4. **Unverified Email Write**: User with `email_verified: false` tries writing `/users/userA/tasks/t1` -> DENIED.
5. **Shadow Ghost Field**: User A sends `isAdmin: true` on `/users/userA` create or update -> DENIED.
6. **Client Timestamp Forgery**: User A creates task with `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time` -> DENIED.
7. **Immutable Field Mutation**: User A updates `/users/userA/tasks/t1` attempting to alter `createdAt` or `userId` -> DENIED.
8. **ID Poisoning**: User A attempts creating `/users/userA/tasks/../../etc/passwd` or 500-char ID -> DENIED (`isValidId`).
9. **Array Overflow**: User A creates task with `daysOfWeek: [0,1,2,3,4,5,6,7,8]` -> DENIED (`size() <= 7`).
10. **Oversized String Exhaustion**: User A sends 10,000-char `content` in `coachMessages` -> DENIED (`size() <= 4000`).
11. **Invalid Time Format**: User A creates task with `startTime: "99:99"` -> DENIED (regex check).
12. **Orphaned Subcollection Write**: Creating `/users/userA/tasks/t1` when `/users/userA` profile doc does not exist -> DENIED (`exists(...)`).

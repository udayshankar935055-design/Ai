/**
 * Firestore Security Rules Verification Suite (Phase 0 TDD)
 * Validates that Dirty Dozen adversarial payloads are denied and owner operations succeed.
 */
export interface DirtyPayloadTest {
  id: number;
  name: string;
  path: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED';
  payload?: Record<string, unknown>;
}

export const dirtyDozenPayloads: DirtyPayloadTest[] = [
  {
    id: 1,
    name: 'Cross-Tenant Read',
    path: '/users/userA/tasks/task_1',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Cross-Tenant List',
    path: '/users/userA/completions',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'UID Spoofing on Create',
    path: '/users/userA/tasks/task_spoof',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { userId: 'userB', title: 'Hijack' },
  },
  {
    id: 4,
    name: 'Unverified Email Write',
    path: '/users/userA/tasks/task_unverified',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { userId: 'userA', title: 'Unverified' },
  },
  {
    id: 5,
    name: 'Shadow Ghost Field',
    path: '/users/userA',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { isAdmin: true },
  },
  {
    id: 6,
    name: 'Client Timestamp Forgery',
    path: '/users/userA/tasks/task_time',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { createdAt: '2020-01-01T00:00:00Z' },
  },
  {
    id: 7,
    name: 'Immutable Field Mutation',
    path: '/users/userA/tasks/task_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { userId: 'userB' },
  },
  {
    id: 8,
    name: 'ID Poisoning',
    path: '/users/userA/tasks/invalid$id!@',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Array Overflow',
    path: '/users/userA/tasks/task_overflow',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { daysOfWeek: [0, 1, 2, 3, 4, 5, 6, 7] },
  },
  {
    id: 10,
    name: 'Oversized String Exhaustion',
    path: '/users/userA/coachMessages/msg_big',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { content: 'x'.repeat(5000) },
  },
  {
    id: 11,
    name: 'Invalid Time Format',
    path: '/users/userA/tasks/task_bad_time',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { startTime: '99:99' },
  },
  {
    id: 12,
    name: 'Orphaned Subcollection Write',
    path: '/users/missingUser/tasks/task_orphan',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
  },
];

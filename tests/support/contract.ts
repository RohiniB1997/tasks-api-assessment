/**
 * Facts copied from the written contract and seed data. Every expected value
 * the tests assert is derived from this file, never from a response.
 */

// ---- error codes ---------------------------------------------------------

export const BAD_REQUEST = 'BAD_REQUEST';
export const NOT_FOUND = 'NOT_FOUND';
export const FORBIDDEN = 'FORBIDDEN';
export const CONFLICT = 'CONFLICT';
export type ErrorCode = typeof BAD_REQUEST | typeof NOT_FOUND | typeof FORBIDDEN | typeof CONFLICT;

// ---- enums ---------------------------------------------------------------

export const CATEGORIES = ['BUG', 'REQUEST'] as const;
export const PRIORITIES = ['LOW', 'MEDIUM', 'HIGH'] as const;
export const DEFAULT_PRIORITY = 'MEDIUM';
export type Category = (typeof CATEGORIES)[number];
export type Priority = (typeof PRIORITIES)[number];

export const STATES = ['Open', 'InProgress', 'InReview', 'Done', 'Canceled'] as const;
export type State = (typeof STATES)[number];
export const FINAL_STATES: readonly State[] = ['Done', 'Canceled'];

export const EVENTS = ['CLAIM', 'SUBMIT_FOR_REVIEW', 'COMPLETE', 'CANCEL'] as const;
export type Event = (typeof EVENTS)[number];

/** The workflow table from the contract: allowed source states and result. */
export const WORKFLOW: Readonly<Record<Event, { from: readonly State[]; to: State }>> = {
  CLAIM: { from: ['Open'], to: 'InProgress' },
  SUBMIT_FOR_REVIEW: { from: ['InProgress'], to: 'InReview' },
  COMPLETE: { from: ['InReview'], to: 'Done' },
  CANCEL: { from: ['Open', 'InProgress', 'InReview'], to: 'Canceled' },
};

// ---- limits --------------------------------------------------------------

export const NAME_MAX_LENGTH = 100;
export const PAGE_SIZE_DEFAULT = 10;
export const PAGE_SIZE_MIN = 1;
export const PAGE_SIZE_MAX = 50;

// ---- users ---------------------------------------------------------------

export interface User {
  id: string;
  token: string;
  tenant: 'A' | 'B';
  isAdmin: boolean;
}

export const A_ADMIN: User = { id: 'a-admin', token: 'token-a-admin', tenant: 'A', isAdmin: true };
export const A_USER1: User = { id: 'a-user1', token: 'token-a-user1', tenant: 'A', isAdmin: false };
export const A_USER2: User = { id: 'a-user2', token: 'token-a-user2', tenant: 'A', isAdmin: false };
export const A_USER3: User = { id: 'a-user3', token: 'token-a-user3', tenant: 'A', isAdmin: false };
export const B_ADMIN: User = { id: 'b-admin', token: 'token-b-admin', tenant: 'B', isAdmin: true };
export const ALL_USERS: readonly User[] = [A_ADMIN, A_USER1, A_USER2, A_USER3, B_ADMIN];

// ---- seed data -----------------------------------------------------------

export interface SeedTask {
  id: string;
  tenantId: 'A' | 'B';
  name: string;
  category: Category;
  priority: Priority;
  state: State;
  createdBy: string;
  assignee: string | null;
  assigneePool: string[];
}

/** Listed in createdAt order, exactly as in the assignment. */
export const SEED_TASKS: readonly SeedTask[] = [
  { id: 'task-01', tenantId: 'A', name: 'Fix login timeout', category: 'BUG', priority: 'HIGH', state: 'Open', createdBy: 'a-admin', assignee: null, assigneePool: ['a-user1', 'a-user2'] },
  { id: 'task-02', tenantId: 'A', name: 'Update onboarding guide', category: 'REQUEST', priority: 'MEDIUM', state: 'InProgress', createdBy: 'a-admin', assignee: 'a-user1', assigneePool: ['a-user1'] },
  { id: 'task-03', tenantId: 'A', name: 'Review export format', category: 'REQUEST', priority: 'LOW', state: 'InReview', createdBy: 'a-admin', assignee: 'a-user1', assigneePool: ['a-user1', 'a-user2'] },
  { id: 'task-04', tenantId: 'A', name: 'Resolve report crash', category: 'BUG', priority: 'MEDIUM', state: 'Done', createdBy: 'a-admin', assignee: 'a-user2', assigneePool: ['a-user2'] },
  { id: 'task-05', tenantId: 'A', name: 'Add dark mode', category: 'REQUEST', priority: 'LOW', state: 'Canceled', createdBy: 'a-user1', assignee: null, assigneePool: [] },
  { id: 'task-06', tenantId: 'A', name: 'Triage new tickets', category: 'BUG', priority: 'MEDIUM', state: 'Open', createdBy: 'a-admin', assignee: null, assigneePool: [] },
  { id: 'task-07', tenantId: 'B', name: 'Tenant B task', category: 'BUG', priority: 'HIGH', state: 'Open', createdBy: 'b-admin', assignee: null, assigneePool: [] },
  { id: 'task-08', tenantId: 'A', name: 'Patch dependency', category: 'BUG', priority: 'HIGH', state: 'Open', createdBy: 'a-admin', assignee: null, assigneePool: ['a-user1'] },
];

export function seedTask(id: string): SeedTask {
  const task = SEED_TASKS.find((candidate) => candidate.id === id);
  if (!task) throw new Error(`No seed task ${id}`);
  return task;
}

export function seedIdsOf(tenant: 'A' | 'B'): string[] {
  return SEED_TASKS.filter((task) => task.tenantId === tenant).map((task) => task.id);
}

/** Seed tasks in a final state are immutable, so tests may use them without a reset. */
export const SEED_DONE_TASK = seedTask('task-04');
export const SEED_CANCELED_TASK = seedTask('task-05');
export const TENANT_A_OPEN_TASK = seedTask('task-01');
export const TENANT_B_TASK = seedTask('task-07');
export const UNKNOWN_TASK_ID = 'task-does-not-exist';

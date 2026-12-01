/**
 * Domain model and business rules of the Tasks API stub.
 *
 * Knows nothing about HTTP or GraphQL. It holds the users, the seed data,
 * the workflow table and the validation rules from the assignment contract,
 * and signals every rule violation with an ApiError carrying a contract code.
 */

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export type ErrorCode = 'BAD_REQUEST' | 'NOT_FOUND' | 'FORBIDDEN' | 'CONFLICT';

export class ApiError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------

export interface User {
  id: string;
  tenantId: string;
  role: 'admin' | 'user';
}

const USERS_BY_TOKEN: ReadonlyMap<string, User> = new Map([
  ['token-a-admin', { id: 'a-admin', tenantId: 'A', role: 'admin' }],
  ['token-a-user1', { id: 'a-user1', tenantId: 'A', role: 'user' }],
  ['token-a-user2', { id: 'a-user2', tenantId: 'A', role: 'user' }],
  ['token-a-user3', { id: 'a-user3', tenantId: 'A', role: 'user' }],
  ['token-b-admin', { id: 'b-admin', tenantId: 'B', role: 'admin' }],
]);

const USERS_BY_ID: ReadonlyMap<string, User> = new Map(
  [...USERS_BY_TOKEN.values()].map((user) => [user.id, user]),
);

export function userForToken(token: string | undefined): User | undefined {
  return token ? USERS_BY_TOKEN.get(token) : undefined;
}

// ---------------------------------------------------------------------------
// Workflow
// ---------------------------------------------------------------------------

export type TaskState = 'Open' | 'InProgress' | 'InReview' | 'Done' | 'Canceled';
export type TaskEvent = 'CLAIM' | 'SUBMIT_FOR_REVIEW' | 'COMPLETE' | 'CANCEL';
export type Category = 'BUG' | 'REQUEST';
export type Priority = 'LOW' | 'MEDIUM' | 'HIGH';

const FINAL_STATES: ReadonlySet<TaskState> = new Set(['Done', 'Canceled']);

const WORKFLOW: Readonly<Record<TaskEvent, { from: readonly TaskState[]; to: TaskState }>> = {
  CLAIM: { from: ['Open'], to: 'InProgress' },
  SUBMIT_FOR_REVIEW: { from: ['InProgress'], to: 'InReview' },
  COMPLETE: { from: ['InReview'], to: 'Done' },
  CANCEL: { from: ['Open', 'InProgress', 'InReview'], to: 'Canceled' },
};

const CATEGORIES: readonly string[] = ['BUG', 'REQUEST'];
const PRIORITIES: readonly string[] = ['LOW', 'MEDIUM', 'HIGH'];
const NAME_MAX_LENGTH = 100;
const PAGE_SIZE_DEFAULT = 10;
const PAGE_SIZE_MIN = 1;
const PAGE_SIZE_MAX = 50;

function mayPerform(user: User, task: Task, event: TaskEvent): boolean {
  switch (event) {
    case 'CLAIM':
      return task.assigneePool.length === 0 || task.assigneePool.includes(user.id);
    case 'SUBMIT_FOR_REVIEW':
    case 'COMPLETE':
      return task.assignee === user.id;
    case 'CANCEL':
      return task.createdBy === user.id || user.role === 'admin';
  }
}

// ---------------------------------------------------------------------------
// Task
// ---------------------------------------------------------------------------

export interface ExternalRef {
  system: string;
  reference: string;
}

export interface Task {
  id: string;
  tenantId: string;
  name: string;
  category: Category;
  priority: Priority;
  state: TaskState;
  createdBy: string;
  assignee: string | null;
  assigneePool: string[];
  externalRefs: ExternalRef[];
  createdAt: Date;
  updatedAt: Date;
  closedAt: Date | null;
  /** Insertion order; what the opaque cursors encode. */
  sequence: number;
}

export interface CreateTaskInput {
  name?: unknown;
  category?: unknown;
  priority?: unknown;
  assigneePool?: unknown;
  externalRefs?: unknown;
}

export interface TaskFilter {
  state?: TaskState | null;
  category?: Category | null;
  priority?: Priority | null;
}

export interface TaskPage {
  totalCount: number;
  edges: { cursor: string; node: Task }[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
}

// ---------------------------------------------------------------------------
// Cursors: base64 of the task's insertion sequence. Opaque to clients.
// ---------------------------------------------------------------------------

const CURSOR_PREFIX = 'seq:';

function encodeCursor(task: Task): string {
  return Buffer.from(`${CURSOR_PREFIX}${task.sequence}`).toString('base64url');
}

function decodeCursor(cursor: string): number {
  const raw = Buffer.from(cursor, 'base64url').toString('utf8');
  const digits = raw.startsWith(CURSOR_PREFIX) ? raw.slice(CURSOR_PREFIX.length) : '';
  if (!/^\d+$/.test(digits)) {
    throw new ApiError('BAD_REQUEST', 'Invalid cursor');
  }
  return Number(digits);
}

// ---------------------------------------------------------------------------
// Seed data, copied from the assignment
// ---------------------------------------------------------------------------

type SeedRow = [string, string, string, Category, Priority, TaskState, string, string | null, string[]];

const SEED_ROWS: readonly SeedRow[] = [
  ['task-01', 'A', 'Fix login timeout', 'BUG', 'HIGH', 'Open', 'a-admin', null, ['a-user1', 'a-user2']],
  ['task-02', 'A', 'Update onboarding guide', 'REQUEST', 'MEDIUM', 'InProgress', 'a-admin', 'a-user1', ['a-user1']],
  ['task-03', 'A', 'Review export format', 'REQUEST', 'LOW', 'InReview', 'a-admin', 'a-user1', ['a-user1', 'a-user2']],
  ['task-04', 'A', 'Resolve report crash', 'BUG', 'MEDIUM', 'Done', 'a-admin', 'a-user2', ['a-user2']],
  ['task-05', 'A', 'Add dark mode', 'REQUEST', 'LOW', 'Canceled', 'a-user1', null, []],
  ['task-06', 'A', 'Triage new tickets', 'BUG', 'MEDIUM', 'Open', 'a-admin', null, []],
  ['task-07', 'B', 'Tenant B task', 'BUG', 'HIGH', 'Open', 'b-admin', null, []],
  ['task-08', 'A', 'Patch dependency', 'BUG', 'HIGH', 'Open', 'a-admin', null, ['a-user1']],
];

const SEED_EPOCH_MS = Date.UTC(2026, 0, 1);
const ONE_MINUTE_MS = 60_000;

// ---------------------------------------------------------------------------
// Store
// ---------------------------------------------------------------------------

/**
 * In-memory task store. Node runs request handlers on one thread and every
 * method here is synchronous, so each call is atomic without locking.
 */
export class TaskStore {
  private tasks = new Map<string, Task>();
  private nextSequence = 1;
  private nextIdNumber = 1;
  private lastTimestampMs = 0;

  constructor() {
    this.reset();
  }

  /** Restore the seed data. Exposed to tests through /__admin/reset. */
  reset(): void {
    this.tasks = new Map();
    this.nextSequence = 1;
    SEED_ROWS.forEach(([id, tenantId, name, category, priority, state, createdBy, assignee, pool], index) => {
      const stamp = new Date(SEED_EPOCH_MS + index * ONE_MINUTE_MS);
      this.insert({
        id,
        tenantId,
        name,
        category,
        priority,
        state,
        createdBy,
        assignee,
        assigneePool: [...pool],
        externalRefs: [],
        createdAt: stamp,
        updatedAt: stamp,
        closedAt: FINAL_STATES.has(state) ? stamp : null,
        sequence: 0,
      });
    });
    this.nextIdNumber = SEED_ROWS.length + 1;
    this.lastTimestampMs = SEED_EPOCH_MS + SEED_ROWS.length * ONE_MINUTE_MS;
  }

  // ---- queries -------------------------------------------------------------

  get(user: User, taskId: string): Task {
    return structuredClone(this.visibleTask(user, taskId));
  }

  list(user: User, filter: TaskFilter | null | undefined, first: number | null | undefined, after: string | null | undefined): TaskPage {
    const pageSize = first ?? PAGE_SIZE_DEFAULT;
    if (!Number.isInteger(pageSize) || pageSize < PAGE_SIZE_MIN || pageSize > PAGE_SIZE_MAX) {
      throw new ApiError('BAD_REQUEST', `first must be between ${PAGE_SIZE_MIN} and ${PAGE_SIZE_MAX}`);
    }
    const afterSequence = after == null ? 0 : decodeCursor(after);

    const matching = this.tasksInCreationOrder().filter(
      (task) => task.tenantId === user.tenantId && matchesFilter(task, filter ?? {}),
    );
    const remaining = matching.filter((task) => task.sequence > afterSequence);
    const page = remaining.slice(0, pageSize);
    const last = page.at(-1);

    return {
      totalCount: matching.length,
      edges: page.map((task) => ({ cursor: encodeCursor(task), node: structuredClone(task) })),
      pageInfo: {
        hasNextPage: remaining.length > pageSize,
        endCursor: last ? encodeCursor(last) : null,
      },
    };
  }

  // ---- commands ------------------------------------------------------------

  create(user: User, input: CreateTaskInput): Task {
    const name = validatedName(input.name);
    const category = validatedChoice('category', input.category, CATEGORIES) as Category;
    const priority = validatedChoice('priority', input.priority ?? 'MEDIUM', PRIORITIES) as Priority;
    const assigneePool = validatedPool(user, input.assigneePool ?? []);
    const externalRefs = validatedRefs(input.externalRefs ?? []);
    this.ensureRefsUnused(user.tenantId, externalRefs);

    const now = this.tick();
    const task: Task = {
      id: `task-${String(this.nextIdNumber++).padStart(2, '0')}`,
      tenantId: user.tenantId,
      name,
      category,
      priority,
      state: 'Open',
      createdBy: user.id,
      assignee: null,
      assigneePool,
      externalRefs,
      createdAt: now,
      updatedAt: now,
      closedAt: null,
      sequence: 0,
    };
    this.insert(task);
    return structuredClone(task);
  }

  /**
   * Contract order of checks: input valid, then task exists for the caller,
   * then event allowed from the current state, then caller permitted.
   */
  transition(user: User, taskId: string, event: string): Task {
    if (!isTaskEvent(event)) {
      throw new ApiError('BAD_REQUEST', `Unknown event ${event}`);
    }
    if (taskId.trim() === '') {
      throw new ApiError('BAD_REQUEST', 'taskId is required');
    }

    const task = this.visibleTask(user, taskId);
    const rule = WORKFLOW[event];
    if (!rule.from.includes(task.state)) {
      throw new ApiError('CONFLICT', `${event} is not allowed from state ${task.state}`);
    }
    if (!mayPerform(user, task, event)) {
      throw new ApiError('FORBIDDEN', `Caller may not perform ${event} on this task`);
    }

    const now = this.tick();
    if (event === 'CLAIM') {
      task.assignee = user.id;
    }
    task.state = rule.to;
    task.updatedAt = now;
    if (FINAL_STATES.has(rule.to)) {
      task.closedAt = now;
    }
    return structuredClone(task);
  }

  // ---- internals -----------------------------------------------------------

  private insert(task: Task): void {
    task.sequence = this.nextSequence++;
    this.tasks.set(task.id, task);
  }

  private tasksInCreationOrder(): Task[] {
    return [...this.tasks.values()].sort(
      (a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.sequence - b.sequence,
    );
  }

  /** Another tenant's task must be indistinguishable from a missing one. */
  private visibleTask(user: User, taskId: string): Task {
    const task = this.tasks.get(taskId);
    if (!task || task.tenantId !== user.tenantId) {
      throw new ApiError('NOT_FOUND', 'Task not found');
    }
    return task;
  }

  /**
   * A strictly increasing clock (millisecond precision), so every change gets
   * a later updatedAt than the one before, even within the same millisecond.
   */
  private tick(): Date {
    this.lastTimestampMs = Math.max(Date.now(), this.lastTimestampMs + 1);
    return new Date(this.lastTimestampMs);
  }

  private ensureRefsUnused(tenantId: string, refs: ExternalRef[]): void {
    const taken = new Set<string>();
    for (const task of this.tasks.values()) {
      if (task.tenantId === tenantId) {
        task.externalRefs.forEach((ref) => taken.add(refKey(ref)));
      }
    }
    if (refs.some((ref) => taken.has(refKey(ref)))) {
      throw new ApiError('CONFLICT', 'External reference already used in this tenant');
    }
  }
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

function isTaskEvent(value: string): value is TaskEvent {
  return Object.hasOwn(WORKFLOW, value);
}

function validatedName(name: unknown): string {
  if (typeof name !== 'string') {
    throw new ApiError('BAD_REQUEST', 'name is required');
  }
  const trimmed = name.trim();
  // Length counted in Unicode code points, not UTF-16 units (assumption).
  const length = [...trimmed].length;
  if (length < 1 || length > NAME_MAX_LENGTH) {
    throw new ApiError('BAD_REQUEST', `name must be 1-${NAME_MAX_LENGTH} characters after trimming`);
  }
  return trimmed;
}

function validatedChoice(field: string, value: unknown, allowed: readonly string[]): string {
  if (typeof value !== 'string' || !allowed.includes(value)) {
    throw new ApiError('BAD_REQUEST', `${field} must be one of ${allowed.join(', ')}`);
  }
  return value;
}

function validatedPool(user: User, pool: unknown): string[] {
  if (!Array.isArray(pool)) {
    throw new ApiError('BAD_REQUEST', 'assigneePool must be a list');
  }
  for (const memberId of pool) {
    const member = typeof memberId === 'string' ? USERS_BY_ID.get(memberId) : undefined;
    if (!member || member.tenantId !== user.tenantId) {
      throw new ApiError('BAD_REQUEST', 'assigneePool may contain only users of your tenant');
    }
  }
  return [...pool] as string[];
}

function validatedRefs(refs: unknown): ExternalRef[] {
  if (!Array.isArray(refs)) {
    throw new ApiError('BAD_REQUEST', 'externalRefs must be a list');
  }
  const cleaned: ExternalRef[] = [];
  const seen = new Set<string>();
  for (const ref of refs as Partial<ExternalRef>[]) {
    const { system, reference } = ref;
    if (typeof system !== 'string' || typeof reference !== 'string' || !system.trim() || !reference.trim()) {
      throw new ApiError('BAD_REQUEST', 'externalRefs need a non-empty system and reference');
    }
    const key = refKey({ system, reference });
    if (seen.has(key)) {
      throw new ApiError('CONFLICT', 'Duplicate external reference in request');
    }
    seen.add(key);
    cleaned.push({ system, reference });
  }
  return cleaned;
}

function refKey(ref: ExternalRef): string {
  return JSON.stringify([ref.system, ref.reference]);
}

function matchesFilter(task: Task, filter: TaskFilter): boolean {
  return (
    (filter.state == null || task.state === filter.state) &&
    (filter.category == null || task.category === filter.category) &&
    (filter.priority == null || task.priority === filter.priority)
  );
}

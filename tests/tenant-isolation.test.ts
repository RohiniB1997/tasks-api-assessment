/**
 * Tenant isolation on every operation. A task of another tenant must behave
 * exactly like a task that does not exist, for reads and for writes.
 */

import { describe, expect, it } from 'vitest';
import { expectData, expectError, type Connection, type TaskDto } from './support/assertions';
import { as, type ApiResponse } from './support/client';
import {
  A_ADMIN,
  A_USER1,
  A_USER3,
  B_ADMIN,
  BAD_REQUEST,
  EVENTS,
  NOT_FOUND,
  PAGE_SIZE_MAX,
  seedIdsOf,
  TENANT_A_OPEN_TASK,
  TENANT_B_TASK,
  UNKNOWN_TASK_ID,
  type User,
} from './support/contract';
import { createTask, getTask, listTasks, transitionTask } from './support/operations';
import { newTask, readTask, uniqueName } from './support/scenarios';

/** The response minus the free-text message: what a client can branch on. */
function observable(response: ApiResponse) {
  const body = response.body as { data: unknown; errors?: { extensions?: unknown }[] };
  return { status: response.status, data: body.data, errors: body.errors?.map((error) => error.extensions) };
}

async function allTaskIds(user: User): Promise<string[]> {
  const ids: string[] = [];
  let after: string | null = null;
  do {
    const page: Connection = expectData<Connection>(await listTasks(as(user), { first: PAGE_SIZE_MAX, ...(after ? { after } : {}) }), 'tasks');
    page.edges.forEach((edge) => {
      expect(edge.node.tenantId, `${user.id} listed a task of another tenant`).toBe(user.tenant);
      ids.push(edge.node.id);
    });
    after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
  } while (after);
  return ids;
}

describe('reads', () => {
  it.each([
    { case: "tenant A reads tenant B's task-07", reader: A_ADMIN, taskId: TENANT_B_TASK.id },
    { case: "tenant A user reads tenant B's task-07", reader: A_USER3, taskId: TENANT_B_TASK.id },
    { case: "tenant B admin reads tenant A's task-01", reader: B_ADMIN, taskId: TENANT_A_OPEN_TASK.id },
  ])('task(id): $case -> NOT_FOUND', async ({ reader, taskId }) => {
    expectError(await getTask(as(reader), taskId), NOT_FOUND);
  });

  it("task(id): another tenant's task is indistinguishable from a missing one", async () => {
    const foreign = observable(await getTask(as(B_ADMIN), TENANT_A_OPEN_TASK.id));
    const missing = observable(await getTask(as(B_ADMIN), UNKNOWN_TASK_ID));
    expect(foreign).toEqual(missing);
  });

  it('task(id): a task tenant B just created is invisible to tenant A', async () => {
    const bTask = await newTask(B_ADMIN, { name: uniqueName('B only') });
    expectError(await getTask(as(A_ADMIN), bTask.id), NOT_FOUND);
  });

  it('tasks: tenant A lists only tenant A tasks (all its seed tasks, never task-07)', async () => {
    const ids = await allTaskIds(A_ADMIN);
    expect(ids).toEqual(expect.arrayContaining(seedIdsOf('A')));
    expect(ids).not.toContain(TENANT_B_TASK.id);
  });

  it('tasks: tenant B lists only tenant B tasks (task-07, none of tenant A)', async () => {
    const ids = await allTaskIds(B_ADMIN);
    expect(ids).toContain(TENANT_B_TASK.id);
    seedIdsOf('A').forEach((id) => expect(ids).not.toContain(id));
  });

  it("tasks: a new task appears in its own tenant's list only", async () => {
    const aTask = await newTask(A_USER1);
    expect(await allTaskIds(A_USER3)).toContain(aTask.id);
    expect(await allTaskIds(B_ADMIN)).not.toContain(aTask.id);
  });
});

describe('writes', () => {
  it.each(EVENTS.map((event) => ({ event })))(
    "transitionTask $event on another tenant's task by its admin -> NOT_FOUND, task unchanged",
    async ({ event }) => {
      const victim = await newTask(A_ADMIN, { assigneePool: [] }); // empty pool: CLAIM would be open to anyone in A
      expectError(await transitionTask(as(B_ADMIN), victim.id, event), NOT_FOUND);
      expect(await readTask(A_ADMIN, victim.id)).toEqual(victim);
    },
  );

  it("transitionTask on tenant B's seed task-07 by tenant A admin -> NOT_FOUND", async () => {
    expectError(await transitionTask(as(A_ADMIN), TENANT_B_TASK.id, 'CANCEL'), NOT_FOUND);
  });

  it("transitionTask: another tenant's task is indistinguishable from a missing one", async () => {
    const foreign = observable(await transitionTask(as(A_ADMIN), TENANT_B_TASK.id, 'CANCEL'));
    const missing = observable(await transitionTask(as(A_ADMIN), UNKNOWN_TASK_ID, 'CANCEL'));
    expect(foreign).toEqual(missing);
  });

  it('createTask always places the task in the caller tenant', async () => {
    const task = expectData<TaskDto>(await createTask(as(B_ADMIN), { name: uniqueName('B task'), category: 'REQUEST' }), 'createTask');
    expect(task.tenantId).toBe('B');
  });

  it.each([
    { case: 'tenant A pool naming the tenant B admin', creator: A_ADMIN, pool: [B_ADMIN.id] },
    { case: 'tenant B pool naming a tenant A user', creator: B_ADMIN, pool: [A_USER1.id] },
  ])('createTask: $case -> BAD_REQUEST', async ({ creator, pool }) => {
    expectError(await createTask(as(creator), { name: uniqueName('Cross pool'), category: 'BUG', assigneePool: pool }), BAD_REQUEST);
  });
});

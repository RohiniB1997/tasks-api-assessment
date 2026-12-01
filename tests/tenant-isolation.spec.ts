/**
 * Tenant isolation on every operation. A task of another tenant must behave
 * exactly like a task that does not exist, for reads and for writes.
 */

import type { ApiResponse } from './support/api';
import { expectError } from './support/assertions';
import {
  A_ADMIN,
  A_USER1,
  A_USER3,
  B_ADMIN,
  BAD_REQUEST,
  EVENTS,
  NOT_FOUND,
  seedIdsOf,
  TENANT_A_OPEN_TASK,
  TENANT_B_TASK,
  UNKNOWN_TASK_ID,
} from './support/contract';
import { expect, test } from './support/fixtures';
import { uniqueName } from './support/tasks';

/** The response minus the free-text message: what a client can branch on. */
function observable(response: ApiResponse) {
  const body = response.body as { data: unknown; errors?: { extensions?: unknown }[] };
  return { status: response.status, data: body.data, errors: body.errors?.map((error) => error.extensions) };
}

test.describe('reads', () => {
  const crossTenantReads = [
    { name: "tenant A admin reads tenant B's task-07", reader: A_ADMIN, taskId: TENANT_B_TASK.id },
    { name: "tenant A user reads tenant B's task-07", reader: A_USER3, taskId: TENANT_B_TASK.id },
    { name: "tenant B admin reads tenant A's task-01", reader: B_ADMIN, taskId: TENANT_A_OPEN_TASK.id },
  ];
  for (const { name, reader, taskId } of crossTenantReads) {
    test(`task(id): ${name} -> NOT_FOUND`, async ({ api }) => {
      expectError(await api.getTask(reader, taskId), NOT_FOUND);
    });
  }

  test("task(id): another tenant's task is indistinguishable from a missing one", async ({ api }) => {
    const foreign = observable(await api.getTask(B_ADMIN, TENANT_A_OPEN_TASK.id));
    const missing = observable(await api.getTask(B_ADMIN, UNKNOWN_TASK_ID));
    expect(foreign).toEqual(missing);
  });

  test('task(id): a task tenant B just created is invisible to tenant A', async ({ api, tasks }) => {
    const bTask = await tasks.create(B_ADMIN, { name: uniqueName('B only') });
    expectError(await api.getTask(A_ADMIN, bTask.id), NOT_FOUND);
  });

  test('tasks: tenant A lists only tenant A tasks (all its seed tasks, never task-07)', async ({ tasks }) => {
    const listed = await tasks.listAll(A_ADMIN);
    listed.forEach((task) => expect(task.tenantId, `tenant A listed ${task.id}`).toBe('A'));
    expect(listed.map((task) => task.id)).toEqual(expect.arrayContaining(seedIdsOf('A')));
    expect(listed.map((task) => task.id)).not.toContain(TENANT_B_TASK.id);
  });

  test('tasks: tenant B lists only tenant B tasks (task-07, none of tenant A)', async ({ tasks }) => {
    const listed = await tasks.listAll(B_ADMIN);
    listed.forEach((task) => expect(task.tenantId, `tenant B listed ${task.id}`).toBe('B'));
    expect(listed.map((task) => task.id)).toContain(TENANT_B_TASK.id);
  });

  test("tasks: a new task appears in its own tenant's list only", async ({ tasks }) => {
    const aTask = await tasks.create(A_USER1);
    expect((await tasks.listAll(A_USER3)).map((task) => task.id)).toContain(aTask.id);
    expect((await tasks.listAll(B_ADMIN)).map((task) => task.id)).not.toContain(aTask.id);
  });
});

test.describe('writes', () => {
  for (const event of EVENTS) {
    test(`transitionTask ${event} on another tenant's task by its admin -> NOT_FOUND, task unchanged`, async ({ api, tasks }) => {
      const victim = await tasks.create(A_ADMIN, { assigneePool: [] }); // empty pool: CLAIM is open to anyone in A
      expectError(await api.transitionTask(B_ADMIN, victim.id, event), NOT_FOUND);
      expect(await tasks.read(A_ADMIN, victim.id)).toEqual(victim);
    });
  }

  test("transitionTask on tenant B's seed task-07 by tenant A admin -> NOT_FOUND", async ({ api }) => {
    expectError(await api.transitionTask(A_ADMIN, TENANT_B_TASK.id, 'CANCEL'), NOT_FOUND);
  });

  test("transitionTask: another tenant's task is indistinguishable from a missing one", async ({ api }) => {
    const foreign = observable(await api.transitionTask(A_ADMIN, TENANT_B_TASK.id, 'CANCEL'));
    const missing = observable(await api.transitionTask(A_ADMIN, UNKNOWN_TASK_ID, 'CANCEL'));
    expect(foreign).toEqual(missing);
  });

  test('createTask always places the task in the caller tenant', async ({ tasks }) => {
    expect((await tasks.create(B_ADMIN, { category: 'REQUEST' })).tenantId).toBe('B');
  });

  const crossPools = [
    { name: 'tenant A pool naming the tenant B admin', creator: A_ADMIN, pool: [B_ADMIN.id] },
    { name: 'tenant B pool naming a tenant A user', creator: B_ADMIN, pool: [A_USER1.id] },
  ];
  for (const { name, creator, pool } of crossPools) {
    test(`createTask: ${name} -> BAD_REQUEST`, async ({ api }) => {
      expectError(await api.createTask(creator, { name: uniqueName('Cross pool'), category: 'BUG', assigneePool: pool }), BAD_REQUEST);
    });
  }
});

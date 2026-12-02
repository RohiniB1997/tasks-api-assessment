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

test.describe("Tenant isolation: reading another tenant's tasks", () => {
  const crossTenantReads = [
    { name: "a tenant A admin reads tenant B's task-07", reader: A_ADMIN, taskId: TENANT_B_TASK.id },
    { name: "a tenant A user reads tenant B's task-07", reader: A_USER3, taskId: TENANT_B_TASK.id },
    { name: "a tenant B admin reads tenant A's task-01", reader: B_ADMIN, taskId: TENANT_A_OPEN_TASK.id },
  ];
  for (const { name, reader, taskId } of crossTenantReads) {
    test(`When ${name}, then NOT_FOUND`, async ({ api }) => {
      expectError(await api.getTask(reader, taskId), NOT_FOUND);
    });
  }

  test("When another tenant's task is read, then the response is identical to a missing task", async ({ api }) => {
    const foreign = observable(await api.getTask(B_ADMIN, TENANT_A_OPEN_TASK.id));
    const missing = observable(await api.getTask(B_ADMIN, UNKNOWN_TASK_ID));
    expect(foreign).toEqual(missing);
  });

  test('When tenant A reads a task tenant B just created, then NOT_FOUND', async ({ api, tasks }) => {
    const bTask = await tasks.create(B_ADMIN, { name: uniqueName('B only') });
    expectError(await api.getTask(A_ADMIN, bTask.id), NOT_FOUND);
  });

  test('When tenant A lists tasks, then only tenant A tasks are returned (never task-07)', async ({ tasks }) => {
    const listed = await tasks.listAll(A_ADMIN);
    listed.forEach((task) => expect(task.tenantId, `tenant A listed ${task.id}`).toBe('A'));
    expect(listed.map((task) => task.id)).toEqual(expect.arrayContaining(seedIdsOf('A')));
    expect(listed.map((task) => task.id)).not.toContain(TENANT_B_TASK.id);
  });

  test('When tenant B lists tasks, then only tenant B tasks are returned', async ({ tasks }) => {
    const listed = await tasks.listAll(B_ADMIN);
    listed.forEach((task) => expect(task.tenantId, `tenant B listed ${task.id}`).toBe('B'));
    expect(listed.map((task) => task.id)).toContain(TENANT_B_TASK.id);
  });

  test("When a task is created, then it shows only in its own tenant's list", async ({ tasks }) => {
    const aTask = await tasks.create(A_USER1);
    expect((await tasks.listAll(A_USER3)).map((task) => task.id)).toContain(aTask.id);
    expect((await tasks.listAll(B_ADMIN)).map((task) => task.id)).not.toContain(aTask.id);
  });
});

test.describe("Tenant isolation: changing another tenant's tasks", () => {
  for (const event of EVENTS) {
    test(`When another tenant's admin sends ${event}, then NOT_FOUND and the task is unchanged`, async ({ api, tasks }) => {
      const victim = await tasks.create(A_ADMIN, { assigneePool: [] }); // empty pool: CLAIM is open to anyone in A
      expectError(await api.transitionTask(B_ADMIN, victim.id, event), NOT_FOUND);
      expect(await tasks.read(A_ADMIN, victim.id)).toEqual(victim);
    });
  }

  test("When a tenant A admin cancels tenant B's task-07, then NOT_FOUND", async ({ api }) => {
    expectError(await api.transitionTask(A_ADMIN, TENANT_B_TASK.id, 'CANCEL'), NOT_FOUND);
  });

  test("When another tenant's task is changed, then the response is identical to a missing task", async ({ api }) => {
    const foreign = observable(await api.transitionTask(A_ADMIN, TENANT_B_TASK.id, 'CANCEL'));
    const missing = observable(await api.transitionTask(A_ADMIN, UNKNOWN_TASK_ID, 'CANCEL'));
    expect(foreign).toEqual(missing);
  });

  test("When a user creates a task, then it is placed in the user's own tenant", async ({ tasks }) => {
    expect((await tasks.create(B_ADMIN, { category: 'REQUEST' })).tenantId).toBe('B');
  });

  const crossPools = [
    { name: 'a tenant A task has the tenant B admin in its pool', creator: A_ADMIN, pool: [B_ADMIN.id] },
    { name: 'a tenant B task has a tenant A user in its pool', creator: B_ADMIN, pool: [A_USER1.id] },
  ];
  for (const { name, creator, pool } of crossPools) {
    test(`When ${name}, then BAD_REQUEST`, async ({ api }) => {
      expectError(await api.createTask(creator, { name: uniqueName('Cross pool'), category: 'BUG', assigneePool: pool }), BAD_REQUEST);
    });
  }
});

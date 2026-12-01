/** task(id): read one task. Expected values come from the seed data. */

import { describe, expect, it } from 'vitest';
import { expectData, expectError, expectTaskShape, type TaskDto } from './support/assertions';
import { as } from './support/client';
import {
  A_ADMIN,
  A_USER1,
  A_USER3,
  BAD_REQUEST,
  NOT_FOUND,
  SEED_TASKS,
  UNKNOWN_TASK_ID,
  type SeedTask,
} from './support/contract';
import { getTask, TASK_FIELDS } from './support/operations';
import { newTask } from './support/scenarios';

/** Seed tasks that no test ever changes: final states (rejections only). */
const IMMUTABLE_SEED_TASKS = SEED_TASKS.filter((task) => task.state === 'Done' || task.state === 'Canceled');

function expectMatchesSeed(task: TaskDto, seed: SeedTask): void {
  expect(task).toMatchObject({
    id: seed.id,
    tenantId: seed.tenantId,
    name: seed.name,
    category: seed.category,
    priority: seed.priority,
    state: seed.state,
    createdBy: seed.createdBy,
    assignee: seed.assignee,
    assigneePool: seed.assigneePool,
    externalRefs: [],
  });
}

describe('task(id)', () => {
  it.each(IMMUTABLE_SEED_TASKS.map((task) => ({ id: task.id, task })))(
    'returns seed task $id with every field as seeded',
    async ({ task: seed }) => {
      const task = expectData<TaskDto>(await getTask(as(A_ADMIN), seed.id), 'task');
      expectTaskShape(task);
      expectMatchesSeed(task, seed);
      // Done and Canceled set closedAt (checked in expectTaskShape).
    },
  );

  it('any user of the tenant can read a task they are not involved in', async () => {
    const created = await newTask(A_ADMIN, { assigneePool: [A_USER1.id] });
    const task = expectData<TaskDto>(await getTask(as(A_USER3), created.id), 'task');
    expectTaskShape(task);
    expect(task).toEqual(created);
  });

  it('returns exactly what createTask returned', async () => {
    const created = await newTask(A_USER1, { priority: 'LOW', externalRefs: [{ system: 'JIRA', reference: `R-${Date.now()}` }] });
    expect(expectData<TaskDto>(await getTask(as(A_USER1), created.id), 'task')).toEqual(created);
  });

  it('returns only the fields that were asked for', async () => {
    const response = await as(A_ADMIN).execute('query ($id: ID!) { task(id: $id) { id state } }', { id: 'task-04' });
    expect(expectData(response, 'task')).toEqual({ id: 'task-04', state: 'Done' });
  });

  it('unknown id -> NOT_FOUND', async () => {
    expectError(await getTask(as(A_ADMIN), UNKNOWN_TASK_ID), NOT_FOUND);
  });

  it('null id -> BAD_REQUEST', async () => {
    expectError(await as(A_ADMIN).execute(`query ($id: ID!) { task(id: $id) { ${TASK_FIELDS} } }`, { id: null }), BAD_REQUEST);
  });
});

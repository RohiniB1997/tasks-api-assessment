/** task(id): read one task. Expected values come from the seed data. */

import { expectData, expectError, expectTaskShape, type TaskDto } from './support/assertions';
import { A_ADMIN, A_USER1, A_USER3, BAD_REQUEST, NOT_FOUND, SEED_TASKS, UNKNOWN_TASK_ID } from './support/contract';
import { expect, test } from './support/fixtures';
import { uniqueSuffix } from './support/tasks';

/** Seed tasks in a final state: no test can change them, so reading them is safe in parallel. */
const IMMUTABLE_SEED_TASKS = SEED_TASKS.filter((task) => task.state === 'Done' || task.state === 'Canceled');

test.describe('Read one task: task(id)', () => {
  for (const seed of IMMUTABLE_SEED_TASKS) {
    test(`When seed ${seed.id} is read, then every field matches the seed`, async ({ api }) => {
      const task = expectData<TaskDto>(await api.getTask(A_ADMIN, seed.id), 'task');
      expectTaskShape(task); // includes: Done and Canceled have a closedAt
      expect(task).toMatchObject({ ...seed, externalRefs: [] });
    });
  }

  test('When a user reads a task they have no role on, then it is returned', async ({ api, tasks }) => {
    const created = await tasks.create(A_ADMIN, { assigneePool: [A_USER1.id] });
    const task = expectData<TaskDto>(await api.getTask(A_USER3, created.id), 'task');
    expectTaskShape(task);
    expect(task).toEqual(created);
  });

  test('When a new task is read, then it equals what createTask returned', async ({ tasks }) => {
    const created = await tasks.create(A_USER1, { priority: 'LOW', externalRefs: [{ system: 'JIRA', reference: `R-${uniqueSuffix()}` }] });
    expect(await tasks.read(A_USER1, created.id)).toEqual(created);
  });

  test('When only some fields are requested, then only those fields are returned', async ({ api }) => {
    const response = await api.execute(A_ADMIN, 'query ($id: ID!) { task(id: $id) { id state } }', { id: 'task-04' });
    expect(expectData(response, 'task')).toEqual({ id: 'task-04', state: 'Done' });
  });

  test('When the id does not exist, then NOT_FOUND', async ({ api }) => {
    expectError(await api.getTask(A_ADMIN, UNKNOWN_TASK_ID), NOT_FOUND);
  });

  test('When the id is null, then BAD_REQUEST', async ({ api }) => {
    expectError(await api.getTask(A_ADMIN, null), BAD_REQUEST);
  });
});

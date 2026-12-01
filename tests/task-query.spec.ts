/** task(id): read one task. Expected values come from the seed data. */

import { expectData, expectError, expectTaskShape, type TaskDto } from './support/assertions';
import { A_ADMIN, A_USER1, A_USER3, BAD_REQUEST, NOT_FOUND, SEED_TASKS, UNKNOWN_TASK_ID } from './support/contract';
import { expect, test } from './support/fixtures';
import { uniqueSuffix } from './support/tasks';

/** Seed tasks in a final state: no test can change them, so reading them is safe in parallel. */
const IMMUTABLE_SEED_TASKS = SEED_TASKS.filter((task) => task.state === 'Done' || task.state === 'Canceled');

test.describe('task(id)', () => {
  for (const seed of IMMUTABLE_SEED_TASKS) {
    test(`returns seed task ${seed.id} with every field as seeded`, async ({ api }) => {
      const task = expectData<TaskDto>(await api.getTask(A_ADMIN, seed.id), 'task');
      expectTaskShape(task); // includes: Done and Canceled have a closedAt
      expect(task).toMatchObject({ ...seed, externalRefs: [] });
    });
  }

  test('any user of the tenant can read a task they are not involved in', async ({ api, tasks }) => {
    const created = await tasks.create(A_ADMIN, { assigneePool: [A_USER1.id] });
    const task = expectData<TaskDto>(await api.getTask(A_USER3, created.id), 'task');
    expectTaskShape(task);
    expect(task).toEqual(created);
  });

  test('returns exactly what createTask returned', async ({ tasks }) => {
    const created = await tasks.create(A_USER1, { priority: 'LOW', externalRefs: [{ system: 'JIRA', reference: `R-${uniqueSuffix()}` }] });
    expect(await tasks.read(A_USER1, created.id)).toEqual(created);
  });

  test('returns only the fields that were asked for', async ({ api }) => {
    const response = await api.execute(A_ADMIN, 'query ($id: ID!) { task(id: $id) { id state } }', { id: 'task-04' });
    expect(expectData(response, 'task')).toEqual({ id: 'task-04', state: 'Done' });
  });

  test('unknown id -> NOT_FOUND', async ({ api }) => {
    expectError(await api.getTask(A_ADMIN, UNKNOWN_TASK_ID), NOT_FOUND);
  });

  test('null id -> BAD_REQUEST', async ({ api }) => {
    expectError(await api.getTask(A_ADMIN, null), BAD_REQUEST);
  });
});

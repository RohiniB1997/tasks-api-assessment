/**
 * transitionTask order of checks (contract): input valid, then task exists
 * for the caller, then event allowed from the current state, then caller
 * permitted. Each case breaks two rules at once; the earlier check must win.
 */

import { expectError } from './support/assertions';
import {
  A_ADMIN,
  A_USER3,
  B_ADMIN,
  BAD_REQUEST,
  CONFLICT,
  NOT_FOUND,
  SEED_DONE_TASK,
  TENANT_B_TASK,
  UNKNOWN_TASK_ID,
} from './support/contract';
import { test } from './support/fixtures';
import { TRANSITION_TASK_MUTATION } from './support/operations';

test.describe('1. input validity is checked first', () => {
  const unknownEvent = [
    { name: 'unknown event on an unknown task', taskId: UNKNOWN_TASK_ID },
    { name: "unknown event on another tenant's task", taskId: TENANT_B_TASK.id },
    { name: 'unknown event on a Done task', taskId: SEED_DONE_TASK.id },
  ];
  for (const { name, taskId } of unknownEvent) {
    test(`${name} -> BAD_REQUEST`, async ({ api }) => {
      expectError(await api.transitionTask(A_ADMIN, taskId, 'REOPEN'), BAD_REQUEST);
    });
  }

  const badInput = [
    { name: 'event in lower case', input: { taskId: SEED_DONE_TASK.id, event: 'claim' } },
    { name: 'event missing', input: { taskId: SEED_DONE_TASK.id } },
    { name: 'taskId missing', input: { event: 'CLAIM' } },
    { name: 'taskId null', input: { taskId: null, event: 'CLAIM' } },
  ];
  for (const { name, input } of badInput) {
    test(`${name} -> BAD_REQUEST`, async ({ api }) => {
      expectError(await api.execute(A_ADMIN, TRANSITION_TASK_MUTATION, { input }), BAD_REQUEST);
    });
  }
});

test.describe('2. existence is checked before state and permission', () => {
  test('unknown task with a valid event -> NOT_FOUND', async ({ api }) => {
    expectError(await api.transitionTask(A_ADMIN, UNKNOWN_TASK_ID, 'CANCEL'), NOT_FOUND);
  });

  test("another tenant's task, by an admin who could cancel it in their own tenant -> NOT_FOUND", async ({ api }) => {
    expectError(await api.transitionTask(B_ADMIN, SEED_DONE_TASK.id, 'CANCEL'), NOT_FOUND);
  });

  test("another tenant's Done task with an event the state forbids -> NOT_FOUND, not CONFLICT", async ({ api }) => {
    expectError(await api.transitionTask(B_ADMIN, SEED_DONE_TASK.id, 'COMPLETE'), NOT_FOUND);
  });
});

test.describe('3. state is checked before permission', () => {
  test('COMPLETE on a Done task by someone who is not the assignee -> CONFLICT, not FORBIDDEN', async ({ api }) => {
    expectError(await api.transitionTask(A_USER3, SEED_DONE_TASK.id, 'COMPLETE'), CONFLICT);
  });

  test('SUBMIT_FOR_REVIEW on an Open task by a user outside the pool -> CONFLICT', async ({ api, tasks }) => {
    const task = await tasks.inState('Open');
    expectError(await api.transitionTask(A_USER3, task.id, 'SUBMIT_FOR_REVIEW'), CONFLICT);
  });

  test('CANCEL on a Canceled task by a user who is neither creator nor admin -> CONFLICT', async ({ api, tasks }) => {
    const task = await tasks.inState('Canceled', { creator: A_ADMIN });
    expectError(await api.transitionTask(A_USER3, task.id, 'CANCEL'), CONFLICT);
  });

  test('CLAIM on an InProgress task by a user outside the pool -> CONFLICT', async ({ api, tasks }) => {
    const task = await tasks.inState('InProgress');
    expectError(await api.transitionTask(A_USER3, task.id, 'CLAIM'), CONFLICT);
  });
});

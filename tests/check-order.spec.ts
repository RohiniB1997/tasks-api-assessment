/**
 * transitionTask order of checks (contract): input valid, then task exists
 * for the caller, then event allowed from the current state, then caller
 * permitted. Each case breaks two rules at once; the earlier check must win.
 */

import type { ApiResponse } from './support/api';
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
import { ASSUMPTION, expect, test } from './support/fixtures';
import { TRANSITION_TASK_MUTATION } from './support/operations';

test.describe('Check order 1: invalid input wins (BAD_REQUEST)', () => {
  const unknownEvent = [
    { name: 'the event is unknown and the task does not exist', taskId: UNKNOWN_TASK_ID },
    { name: "the event is unknown and the task is another tenant's", taskId: TENANT_B_TASK.id },
    { name: 'the event is unknown and the task is Done', taskId: SEED_DONE_TASK.id },
  ];
  for (const { name, taskId } of unknownEvent) {
    test(`When ${name}, then BAD_REQUEST`, async ({ api }) => {
      expectError(await api.transitionTask(A_ADMIN, taskId, 'REOPEN'), BAD_REQUEST);
    });
  }

  const badInput = [
    { name: 'the event is in lower case', input: { taskId: SEED_DONE_TASK.id, event: 'claim' } },
    { name: 'the event is missing', input: { taskId: SEED_DONE_TASK.id } },
    { name: 'the taskId is missing', input: { event: 'CLAIM' } },
    { name: 'the taskId is null', input: { taskId: null, event: 'CLAIM' } },
  ];
  for (const { name, input } of badInput) {
    test(`When ${name}, then BAD_REQUEST`, async ({ api }) => {
      expectError(await api.execute(A_ADMIN, TRANSITION_TASK_MUTATION, { input }), BAD_REQUEST);
    });
  }
});

test('When the taskId is an empty string, then BAD_REQUEST (not NOT_FOUND)', ASSUMPTION, async ({ api }) => {
  expectError(await api.transitionTask(A_ADMIN, '', 'CANCEL'), BAD_REQUEST);
});

test.describe('Check order 2: a missing task wins over state and permission (NOT_FOUND)', () => {
  test('When the task does not exist, then NOT_FOUND', async ({ api }) => {
    expectError(await api.transitionTask(A_ADMIN, UNKNOWN_TASK_ID, 'CANCEL'), NOT_FOUND);
  });

  test("When an admin cancels another tenant's task, then NOT_FOUND", async ({ api }) => {
    expectError(await api.transitionTask(B_ADMIN, SEED_DONE_TASK.id, 'CANCEL'), NOT_FOUND);
  });

  test("When an admin sends COMPLETE on another tenant's Done task, then NOT_FOUND (not CONFLICT)", async ({ api }) => {
    expectError(await api.transitionTask(B_ADMIN, SEED_DONE_TASK.id, 'COMPLETE'), NOT_FOUND);
  });
});

test.describe('Check order 3: a wrong state wins over permission (CONFLICT)', () => {
  test('When a non-assignee sends COMPLETE on a Done task, then CONFLICT (not FORBIDDEN)', async ({ api }) => {
    expectError(await api.transitionTask(A_USER3, SEED_DONE_TASK.id, 'COMPLETE'), CONFLICT);
  });

  test('When a user outside the pool sends SUBMIT_FOR_REVIEW on an Open task, then CONFLICT (not FORBIDDEN)', async ({ api, tasks }) => {
    const task = await tasks.inState('Open');
    expectError(await api.transitionTask(A_USER3, task.id, 'SUBMIT_FOR_REVIEW'), CONFLICT);
  });

  test('When a user who is neither creator nor admin cancels a Canceled task, then CONFLICT (not FORBIDDEN)', async ({ api, tasks }) => {
    const task = await tasks.inState('Canceled', { creator: A_ADMIN });
    expectError(await api.transitionTask(A_USER3, task.id, 'CANCEL'), CONFLICT);
  });

  test('When a user outside the pool claims an InProgress task, then CONFLICT (not FORBIDDEN)', async ({ api, tasks }) => {
    const task = await tasks.inState('InProgress');
    expectError(await api.transitionTask(A_USER3, task.id, 'CLAIM'), CONFLICT);
  });
});

// Beyond the assignment. The contract fixes which check wins, but not whether
// the losing checks are reported too. expectError only looks at errors[0], so
// a service that returned [CONFLICT, FORBIDDEN] would pass every test above
// while clients reading errors[] see a rule that did not decide the outcome.
test.describe('Beyond the assignment: only the winning check is reported', () => {
  test('When a request breaks several rules at once, then errors holds exactly one error: the winning one', ASSUMPTION, async ({ api, tasks }) => {
    const openTask = await tasks.inState('Open');
    const cases: { breaks: string; send: () => Promise<ApiResponse>; wins: string }[] = [
      { breaks: 'input + existence + state', send: () => api.transitionTask(A_ADMIN, TENANT_B_TASK.id, 'REOPEN'), wins: BAD_REQUEST },
      { breaks: 'existence + state + permission', send: () => api.transitionTask(B_ADMIN, SEED_DONE_TASK.id, 'COMPLETE'), wins: NOT_FOUND },
      { breaks: 'state + permission', send: () => api.transitionTask(A_USER3, openTask.id, 'SUBMIT_FOR_REVIEW'), wins: CONFLICT },
    ];
    for (const { breaks, send, wins } of cases) {
      const response = await send();
      const codes = (response.body as { errors?: { extensions?: { code?: string } }[] }).errors?.map((error) => error.extensions?.code);
      expect(codes, `breaks ${breaks}: only ${wins} may be reported`).toEqual([wins]);
    }
  });
});

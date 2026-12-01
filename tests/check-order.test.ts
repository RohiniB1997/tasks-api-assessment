/**
 * transitionTask order of checks (contract): input valid, then task exists
 * for the caller, then event allowed from the current state, then caller
 * permitted. Each case breaks two rules at once; the earlier check must win.
 */

import { describe, it } from 'vitest';
import { expectError } from './support/assertions';
import { as } from './support/client';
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
import { TRANSITION_TASK_MUTATION, transitionTask } from './support/operations';
import { taskInState } from './support/scenarios';

describe('input validity is checked first', () => {
  it.each([
    { case: 'unknown event on an unknown task', taskId: UNKNOWN_TASK_ID },
    { case: "unknown event on another tenant's task", taskId: TENANT_B_TASK.id },
    { case: 'unknown event on a Done task', taskId: SEED_DONE_TASK.id },
  ])('$case -> BAD_REQUEST', async ({ taskId }) => {
    expectError(await transitionTask(as(A_ADMIN), taskId, 'REOPEN'), BAD_REQUEST);
  });

  it.each([
    { case: 'event in lower case', input: { taskId: SEED_DONE_TASK.id, event: 'claim' } },
    { case: 'event missing', input: { taskId: SEED_DONE_TASK.id } },
    { case: 'taskId missing', input: { event: 'CLAIM' } },
    { case: 'taskId null', input: { taskId: null, event: 'CLAIM' } },
  ])('$case -> BAD_REQUEST', async ({ input }) => {
    expectError(await as(A_ADMIN).execute(TRANSITION_TASK_MUTATION, { input }), BAD_REQUEST);
  });
});

describe('existence is checked before state and permission', () => {
  it('unknown task with a valid event -> NOT_FOUND', async () => {
    expectError(await transitionTask(as(A_ADMIN), UNKNOWN_TASK_ID, 'CANCEL'), NOT_FOUND);
  });

  it("another tenant's task, by an admin who could cancel it in their own tenant -> NOT_FOUND", async () => {
    expectError(await transitionTask(as(B_ADMIN), SEED_DONE_TASK.id, 'CANCEL'), NOT_FOUND);
  });

  it("another tenant's Done task with an event the state forbids -> NOT_FOUND, not CONFLICT", async () => {
    expectError(await transitionTask(as(B_ADMIN), SEED_DONE_TASK.id, 'COMPLETE'), NOT_FOUND);
  });
});

describe('state is checked before permission', () => {
  it('COMPLETE on a Done task by someone who is not the assignee -> CONFLICT, not FORBIDDEN', async () => {
    expectError(await transitionTask(as(A_USER3), SEED_DONE_TASK.id, 'COMPLETE'), CONFLICT);
  });

  it('SUBMIT_FOR_REVIEW on an Open task by a user outside the pool -> CONFLICT', async () => {
    const task = await taskInState('Open');
    expectError(await transitionTask(as(A_USER3), task.id, 'SUBMIT_FOR_REVIEW'), CONFLICT);
  });

  it('CANCEL on a Canceled task by a user who is neither creator nor admin -> CONFLICT', async () => {
    const task = await taskInState('Canceled', { creator: A_ADMIN });
    expectError(await transitionTask(as(A_USER3), task.id, 'CANCEL'), CONFLICT);
  });

  it('CLAIM on an InProgress task by a user outside the pool -> CONFLICT', async () => {
    const task = await taskInState('InProgress');
    expectError(await transitionTask(as(A_USER3), task.id, 'CLAIM'), CONFLICT);
  });
});

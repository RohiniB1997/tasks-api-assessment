/**
 * transitionTask state machine: the happy path, CANCEL from every allowed
 * state, final states, events from the wrong state, and timestamps.
 * Each test drives its own fresh task, so tests never share state.
 */

import { expectError, expectTaskShape, ms } from './support/assertions';
import {
  A_ADMIN,
  A_USER1,
  A_USER2,
  CONFLICT,
  EVENTS,
  SEED_CANCELED_TASK,
  SEED_DONE_TASK,
  WORKFLOW,
  type Event,
  type State,
  type User,
} from './support/contract';
import { ASSUMPTION, expect, test } from './support/fixtures';

test.describe('Workflow: full path Open -> InProgress -> InReview -> Done', () => {
  test('When a task goes through every step, then assignee, updatedAt and closedAt are set as the contract says', async ({ tasks }) => {
    const open = await tasks.inState('Open', { pool: [A_USER1.id, A_USER2.id] });
    expect(open).toMatchObject({ state: 'Open', assignee: null, closedAt: null });

    const inProgress = await tasks.move(open, A_USER2, 'CLAIM');
    expectTaskShape(inProgress);
    expect(inProgress).toMatchObject({ state: 'InProgress', assignee: A_USER2.id, closedAt: null });

    const inReview = await tasks.move(inProgress, A_USER2, 'SUBMIT_FOR_REVIEW');
    expectTaskShape(inReview);
    expect(inReview).toMatchObject({ state: 'InReview', assignee: A_USER2.id, closedAt: null });

    const done = await tasks.move(inReview, A_USER2, 'COMPLETE');
    expectTaskShape(done);
    expect(done).toMatchObject({ state: 'Done', assignee: A_USER2.id });
    expect(done.closedAt).not.toBeNull();

    // Every successful change updates updatedAt; createdAt never changes.
    const steps = [open, inProgress, inReview, done];
    for (let i = 1; i < steps.length; i++) {
      expect(ms(steps[i]!.updatedAt), `step ${i} must move updatedAt forward`).toBeGreaterThan(ms(steps[i - 1]!.updatedAt));
      expect(steps[i]!.createdAt).toBe(open.createdAt);
    }
    expect(ms(done.closedAt!)).toBeGreaterThanOrEqual(ms(inReview.updatedAt));

    // Fields the workflow does not touch stay as created.
    for (const step of steps) {
      expect(step).toMatchObject({ id: open.id, name: open.name, createdBy: open.createdBy, assigneePool: open.assigneePool });
    }

    // The change is persisted, not only echoed.
    expect(await tasks.read(A_USER1, open.id)).toEqual(done);
  });
});

test.describe('Workflow: CANCEL from each allowed state', () => {
  const creator = A_USER2;
  const cancelers: { who: string; user: User }[] = [
    { who: 'the creator (not an admin)', user: creator },
    { who: 'an admin (not the creator)', user: A_ADMIN },
  ];

  for (const state of WORKFLOW.CANCEL.from) {
    for (const { who, user } of cancelers) {
      test(`When ${who} cancels from ${state}, then Canceled with closedAt set`, async ({ tasks }) => {
        const before = await tasks.inState(state, { creator, worker: A_USER1, pool: [A_USER1.id] });
        const canceled = await tasks.move(before, user, 'CANCEL');

        expectTaskShape(canceled);
        expect(canceled.state).toBe('Canceled');
        expect(canceled.closedAt).not.toBeNull();
        expect(ms(canceled.updatedAt)).toBeGreaterThan(ms(before.updatedAt));
        expect(canceled.assignee, 'CANCEL does not change the assignee').toBe(before.assignee);
      });
    }
  }
});

test.describe('Workflow: Done and Canceled are final (CONFLICT)', () => {
  // For each event, the user who would be permitted if the state allowed it,
  // so the only reason left to refuse is the state (CONFLICT).
  const permittedOnSeedDone: Record<Event, User> = {
    CLAIM: A_USER2, // in task-04's pool
    SUBMIT_FOR_REVIEW: A_USER2, // task-04's assignee
    COMPLETE: A_USER2,
    CANCEL: A_ADMIN, // creator and admin
  };

  for (const event of EVENTS) {
    test(`When ${event} is sent on seed Done task-04, then CONFLICT`, async ({ api, tasks }) => {
      const before = await tasks.read(A_ADMIN, SEED_DONE_TASK.id);
      expectError(await api.transitionTask(permittedOnSeedDone[event], SEED_DONE_TASK.id, event), CONFLICT);
      expect(await tasks.read(A_ADMIN, SEED_DONE_TASK.id)).toEqual(before);
    });

    test(`When ${event} is sent on seed Canceled task-05, then CONFLICT`, async ({ api }) => {
      // task-05: created by a-user1, empty pool, no assignee.
      expectError(await api.transitionTask(A_USER1, SEED_CANCELED_TASK.id, event), CONFLICT);
    });
  }

  for (const state of ['Done', 'Canceled'] as const) {
    for (const event of EVENTS) {
      test(`When ${event} is sent on a new ${state} task, then CONFLICT and the task is unchanged`, async ({ api, tasks }) => {
        const task = await tasks.inState(state, { creator: A_ADMIN, worker: A_USER1 });
        const actor = event === 'CANCEL' ? A_ADMIN : A_USER1; // the permitted user for the event
        expectError(await api.transitionTask(actor, task.id, event), CONFLICT);
        expect(await tasks.read(A_ADMIN, task.id)).toEqual(task);
      });
    }
  }
});

test.describe('Workflow: an event from the wrong state returns CONFLICT', () => {
  const liveStates: State[] = ['Open', 'InProgress', 'InReview'];
  for (const state of liveStates) {
    for (const event of EVENTS.filter((candidate) => !WORKFLOW[candidate].from.includes(state))) {
      test(`When ${event} is sent from ${state}, then CONFLICT and the task is unchanged`, async ({ api, tasks }) => {
        // a-user1 is the pool member and, once claimed, the assignee: permitted
        // for every non-CANCEL event, so the state is the only reason to refuse.
        const task = await tasks.inState(state, { worker: A_USER1 });
        expectError(await api.transitionTask(A_USER1, task.id, event), CONFLICT);
        expect(await tasks.read(A_USER1, task.id)).toEqual(task);
      });
    }
  }

  test('When two pool members CLAIM at the same moment, then exactly one wins and the other gets CONFLICT', ASSUMPTION, async ({ api, tasks }) => {
    const task = await tasks.inState('Open', { pool: [A_USER1.id, A_USER2.id] });
    const claimers = [A_USER1, A_USER2];
    const responses = await Promise.all(claimers.map((user) => api.transitionTask(user, task.id, 'CLAIM')));
    const succeeded = (i: number) => !(responses[i]!.body as { errors?: unknown[] }).errors?.length;

    const winners = claimers.filter((_, i) => succeeded(i));
    expect(winners.map((user) => user.id), 'exactly one of the two simultaneous claims may succeed').toHaveLength(1);
    expectError(responses[claimers.findIndex((_, i) => !succeeded(i))]!, CONFLICT);
    expect((await tasks.read(A_ADMIN, task.id)).assignee, 'the stored assignee is the winner').toBe(winners[0]!.id);
  });

  test('When a second user claims an already claimed task, then CONFLICT and the first assignee stays', async ({ api, tasks }) => {
    const task = await tasks.inState('Open', { pool: [A_USER1.id, A_USER2.id] });
    const claimed = await tasks.move(task, A_USER1, 'CLAIM');
    expectError(await api.transitionTask(A_USER2, task.id, 'CLAIM'), CONFLICT);
    expect((await tasks.read(A_USER1, task.id)).assignee).toBe(claimed.assignee);
  });
});

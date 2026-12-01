/**
 * transitionTask state machine: the happy path, CANCEL from every allowed
 * state, final states, events from the wrong state, and timestamps.
 * Each test drives its own fresh task, so tests never share state.
 */

import { describe, expect, it } from 'vitest';
import { expectError, expectTaskShape, ms, type TaskDto } from './support/assertions';
import { as } from './support/client';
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
import { transitionTask } from './support/operations';
import { move, readTask, taskInState } from './support/scenarios';

describe('full lifecycle Open -> InProgress -> InReview -> Done', () => {
  it('moves through every state, setting assignee, updatedAt and closedAt as the contract says', async () => {
    const open = await taskInState('Open', { pool: [A_USER1.id, A_USER2.id] });
    expect(open).toMatchObject({ state: 'Open', assignee: null, closedAt: null });

    const inProgress = await move(open, A_USER2, 'CLAIM');
    expectTaskShape(inProgress);
    expect(inProgress).toMatchObject({ state: 'InProgress', assignee: A_USER2.id, closedAt: null });

    const inReview = await move(inProgress, A_USER2, 'SUBMIT_FOR_REVIEW');
    expectTaskShape(inReview);
    expect(inReview).toMatchObject({ state: 'InReview', assignee: A_USER2.id, closedAt: null });

    const done = await move(inReview, A_USER2, 'COMPLETE');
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
    expect(await readTask(A_USER1, open.id)).toEqual(done);
  });
});

describe('CANCEL from each allowed state', () => {
  const cancelableStates = WORKFLOW.CANCEL.from;
  const cancelers: { who: string; user: (creator: User) => User }[] = [
    { who: 'the creator (not an admin)', user: (creator) => creator },
    { who: 'an admin (not the creator)', user: () => A_ADMIN },
  ];

  it.each(cancelableStates.flatMap((state) => cancelers.map((canceler) => ({ state, ...canceler }))))(
    'from $state by $who -> Canceled with closedAt',
    async ({ state, user }) => {
      const creator = A_USER2;
      const before = await taskInState(state, { creator, worker: A_USER1, pool: [A_USER1.id] });
      const canceled = await move(before, user(creator), 'CANCEL');

      expectTaskShape(canceled);
      expect(canceled.state).toBe('Canceled');
      expect(canceled.closedAt).not.toBeNull();
      expect(ms(canceled.updatedAt)).toBeGreaterThan(ms(before.updatedAt));
      expect(canceled.assignee, 'CANCEL does not change the assignee').toBe(before.assignee);
    },
  );
});

describe('final states: no further events', () => {
  // For each event, the user who would be permitted if the state allowed it,
  // so the only reason left to refuse is the state (CONFLICT).
  const permittedOnSeedDone: Record<Event, User> = {
    CLAIM: A_USER2, // in task-04 pool
    SUBMIT_FOR_REVIEW: A_USER2, // task-04 assignee
    COMPLETE: A_USER2,
    CANCEL: A_ADMIN, // creator and admin
  };

  it.each(EVENTS.map((event) => ({ event })))('seed Done task-04: $event -> CONFLICT', async ({ event }) => {
    const before = await readTask(A_ADMIN, SEED_DONE_TASK.id);
    expectError(await transitionTask(as(permittedOnSeedDone[event]), SEED_DONE_TASK.id, event), CONFLICT);
    expect(await readTask(A_ADMIN, SEED_DONE_TASK.id)).toEqual(before);
  });

  it.each(EVENTS.map((event) => ({ event })))('seed Canceled task-05: $event -> CONFLICT', async ({ event }) => {
    // task-05: created by a-user1, empty pool, no assignee.
    expectError(await transitionTask(as(A_USER1), SEED_CANCELED_TASK.id, event), CONFLICT);
  });

  it.each((['Done', 'Canceled'] as const).flatMap((state) => EVENTS.map((event) => ({ state, event }))))(
    'fresh $state task: $event -> CONFLICT and the task is unchanged',
    async ({ state, event }) => {
      const task = await taskInState(state, { creator: A_ADMIN, worker: A_USER1 });
      const actor = event === 'CANCEL' ? A_ADMIN : A_USER1; // permitted user for the event
      expectError(await transitionTask(as(actor), task.id, event), CONFLICT);
      expect(await readTask(A_ADMIN, task.id)).toEqual(task);
    },
  );
});

describe('events not allowed from the current (non-final) state -> CONFLICT', () => {
  const liveStates: State[] = ['Open', 'InProgress', 'InReview'];
  const wrongStateCases = liveStates.flatMap((state) =>
    EVENTS.filter((event) => !WORKFLOW[event].from.includes(state)).map((event) => ({ state, event })),
  );

  it.each(wrongStateCases)('$event from $state -> CONFLICT, task unchanged', async ({ state, event }) => {
    // a-user1 is the pool member and, once claimed, the assignee: permitted for
    // every non-CANCEL event, so the state is the only reason to refuse.
    const task: TaskDto = await taskInState(state, { worker: A_USER1 });
    expectError(await transitionTask(as(A_USER1), task.id, event), CONFLICT);
    expect(await readTask(A_USER1, task.id)).toEqual(task);
  });

  it('claiming twice: the second CLAIM -> CONFLICT and the first assignee stays', async () => {
    const task = await taskInState('Open', { pool: [A_USER1.id, A_USER2.id] });
    const claimed = await move(task, A_USER1, 'CLAIM');
    expectError(await transitionTask(as(A_USER2), task.id, 'CLAIM'), CONFLICT);
    expect((await readTask(A_USER1, task.id)).assignee).toBe(claimed.assignee);
  });
});

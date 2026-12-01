/**
 * Who may perform each event. Every case starts from a fresh task in the
 * state the event is allowed from, so the caller is the only variable.
 *
 * Roles per scenario (users of tenant A):
 *   a-admin  admin
 *   a-user1  pool member; the assignee once claimed
 *   a-user2  a second pool member
 *   a-user3  outside the pool (or the non-admin creator, for CANCEL)
 */

import { describe, expect, it } from 'vitest';
import { expectError, type TaskDto } from './support/assertions';
import { as } from './support/client';
import { A_ADMIN, A_USER1, A_USER2, A_USER3, FORBIDDEN, type Event, type State, type User } from './support/contract';
import { transitionTask } from './support/operations';
import { move, readTask, taskInState } from './support/scenarios';

interface Case {
  who: string;
  actor: User;
  allowed: boolean;
}

/** Runs one case: allowed -> the event succeeds; otherwise FORBIDDEN and nothing changes. */
async function check(task: TaskDto, event: Event, { actor, allowed }: Case): Promise<void> {
  if (allowed) {
    const after = await move(task, actor, event);
    if (event === 'CLAIM') expect(after.assignee, 'CLAIM sets assignee to the caller').toBe(actor.id);
    return;
  }
  expectError(await transitionTask(as(actor), task.id, event), FORBIDDEN);
  expect(await readTask(A_ADMIN, task.id), 'a refused event must not change the task').toEqual(task);
}

const POOL = [A_USER1.id, A_USER2.id];

describe('CLAIM: a user in assigneePool, or any tenant user when the pool is empty', () => {
  it.each<Case>([
    { who: 'first pool member', actor: A_USER1, allowed: true },
    { who: 'second pool member', actor: A_USER2, allowed: true },
    { who: 'user outside the pool', actor: A_USER3, allowed: false },
    { who: 'admin outside the pool (admin is not in the CLAIM rule)', actor: A_ADMIN, allowed: false },
  ])('pool [a-user1, a-user2]: $who -> allowed=$allowed', async (testCase) => {
    await check(await taskInState('Open', { creator: A_ADMIN, pool: POOL }), 'CLAIM', testCase);
  });

  it('pool [a-user1, a-user2]: the creator (admin, not in pool) -> FORBIDDEN', async () => {
    const task = await taskInState('Open', { creator: A_ADMIN, pool: POOL });
    await check(task, 'CLAIM', { who: 'creator', actor: A_ADMIN, allowed: false });
  });

  it.each<Case>([
    { who: 'a user', actor: A_USER3, allowed: true },
    { who: 'an admin', actor: A_ADMIN, allowed: true },
  ])('empty pool: $who may claim', async (testCase) => {
    await check(await taskInState('Open', { creator: A_USER1, pool: [] }), 'CLAIM', testCase);
  });
});

describe.each<{ event: Event; from: State }>([
  { event: 'SUBMIT_FOR_REVIEW', from: 'InProgress' },
  { event: 'COMPLETE', from: 'InReview' },
])('$event: the assignee only', ({ event, from }) => {
  it.each<Case>([
    { who: 'the assignee', actor: A_USER1, allowed: true },
    { who: 'the other pool member', actor: A_USER2, allowed: false },
    { who: 'a user outside the pool', actor: A_USER3, allowed: false },
    { who: 'an admin who is also the creator', actor: A_ADMIN, allowed: false },
  ])('$who -> allowed=$allowed', async (testCase) => {
    const task = await taskInState(from, { creator: A_ADMIN, pool: POOL, worker: A_USER1 });
    await check(task, event, testCase);
  });
});

describe('CANCEL: the creator or an admin', () => {
  const states: State[] = ['Open', 'InProgress', 'InReview'];
  const cases: Case[] = [
    { who: 'the creator (a user)', actor: A_USER3, allowed: true },
    { who: 'an admin who is not the creator', actor: A_ADMIN, allowed: true },
    { who: 'the assignee', actor: A_USER1, allowed: false },
    { who: 'another pool member', actor: A_USER2, allowed: false },
  ];

  it.each(states.flatMap((state) => cases.map((testCase) => ({ state, ...testCase }))))(
    'from $state: $who -> allowed=$allowed',
    async ({ state, ...testCase }) => {
      // In Open there is no assignee yet; a-user1 is then just a pool member.
      const task = await taskInState(state, { creator: A_USER3, pool: POOL, worker: A_USER1 });
      await check(task, 'CANCEL', testCase);
    },
  );
});

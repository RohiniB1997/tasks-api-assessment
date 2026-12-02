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

import type { Api } from './support/api';
import { expectError, type TaskDto } from './support/assertions';
import { A_ADMIN, A_USER1, A_USER2, A_USER3, FORBIDDEN, type Event, type State, type User } from './support/contract';
import { expect, test } from './support/fixtures';
import type { Tasks } from './support/tasks';

interface Case {
  who: string;
  actor: User;
  allowed: boolean;
}

/** Allowed: the event succeeds. Not allowed: FORBIDDEN and nothing changes. */
async function check(api: Api, tasks: Tasks, task: TaskDto, event: Event, { actor, allowed }: Case): Promise<void> {
  if (allowed) {
    const after = await tasks.move(task, actor, event);
    if (event === 'CLAIM') expect(after.assignee, 'CLAIM sets assignee to the caller').toBe(actor.id);
    return;
  }
  expectError(await api.transitionTask(actor, task.id, event), FORBIDDEN);
  expect(await tasks.read(A_ADMIN, task.id), 'a refused event must not change the task').toEqual(task);
}

const POOL = [A_USER1.id, A_USER2.id];
const verdict = (allowed: boolean) => (allowed ? 'allowed' : 'FORBIDDEN');

test.describe('CLAIM: a user in assigneePool, or any tenant user when the pool is empty', () => {
  const pooled: Case[] = [
    { who: 'first pool member', actor: A_USER1, allowed: true },
    { who: 'second pool member', actor: A_USER2, allowed: true },
    { who: 'user outside the pool', actor: A_USER3, allowed: false },
    { who: 'admin and creator outside the pool (admins are not in the CLAIM rule)', actor: A_ADMIN, allowed: false },
  ];
  for (const testCase of pooled) {
    test(`pool [a-user1, a-user2]: ${testCase.who} -> ${verdict(testCase.allowed)}`, async ({ api, tasks }) => {
      await check(api, tasks, await tasks.inState('Open', { creator: A_ADMIN, pool: POOL }), 'CLAIM', testCase);
    });
  }

  const emptyPool: Case[] = [
    { who: 'a user', actor: A_USER3, allowed: true },
    { who: 'an admin', actor: A_ADMIN, allowed: true },
  ];
  for (const testCase of emptyPool) {
    test(`empty pool: ${testCase.who} -> ${verdict(testCase.allowed)}`, async ({ api, tasks }) => {
      await check(api, tasks, await tasks.inState('Open', { creator: A_USER1, pool: [] }), 'CLAIM', testCase);
    });
  }
});

const assigneeOnly: { event: Event; from: State }[] = [
  { event: 'SUBMIT_FOR_REVIEW', from: 'InProgress' },
  { event: 'COMPLETE', from: 'InReview' },
];
for (const { event, from } of assigneeOnly) {
  test.describe(`${event}: the assignee only`, () => {
    const cases: Case[] = [
      { who: 'the assignee', actor: A_USER1, allowed: true },
      { who: 'the other pool member', actor: A_USER2, allowed: false },
      { who: 'a user outside the pool', actor: A_USER3, allowed: false },
      { who: 'an admin who is also the creator', actor: A_ADMIN, allowed: false },
    ];
    for (const testCase of cases) {
      test(`${testCase.who} -> ${verdict(testCase.allowed)}`, async ({ api, tasks }) => {
        const task = await tasks.inState(from, { creator: A_ADMIN, pool: POOL, worker: A_USER1 });
        await check(api, tasks, task, event, testCase);
      });
    }
  });
}

test.describe('CANCEL: the creator or an admin', () => {
  const cases: Case[] = [
    { who: 'the creator (a user)', actor: A_USER3, allowed: true },
    { who: 'an admin who is not the creator', actor: A_ADMIN, allowed: true },
    { who: 'the assignee (or, in Open, a pool member)', actor: A_USER1, allowed: false },
    { who: 'another pool member', actor: A_USER2, allowed: false },
  ];
  for (const state of ['Open', 'InProgress', 'InReview'] as const) {
    for (const testCase of cases) {
      test(`from ${state}: ${testCase.who} -> ${verdict(testCase.allowed)}`, async ({ api, tasks }) => {
        const task = await tasks.inState(state, { creator: A_USER3, pool: POOL, worker: A_USER1 });
        await check(api, tasks, task, 'CANCEL', testCase);
      });
    }

    // In the scenario above every non-admin user has a role (creator, assignee
    // or pool member). Here the creator is the admin and the pool is
    // [a-user1], so a-user3 is outside the pool, not the creator, and not
    // an admin.
    test(`from ${state}: a user outside the pool who is neither creator nor admin -> FORBIDDEN`, async ({ api, tasks }) => {
      const task = await tasks.inState(state, { creator: A_ADMIN, pool: [A_USER1.id], worker: A_USER1 });
      await check(api, tasks, task, 'CANCEL', { who: 'outsider', actor: A_USER3, allowed: false });
    });
  }
});

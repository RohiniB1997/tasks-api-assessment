/**
 * Exact numbers from the seed data, e.g. the contract's own example:
 * tasks(first: 2) as token-a-admin -> task-01, task-02, totalCount 7.
 *
 * These are the only tests that need a known starting point. Each one
 * restores the seed through the service's reset hook and is skipped when
 * there is none. Because a reset wipes what other tests created, the
 * Playwright project `seed` runs this file on its own, as the teardown of the
 * `contract` project, after every other test has finished (see
 * playwright.config.ts).
 */

import type { Api } from './support/api';
import { expectConnectionShape, expectData, expectTaskShape, type Connection } from './support/assertions';
import { A_ADMIN, B_ADMIN, PAGE_SIZE_MAX, SEED_TASKS, seedIdsOf, type User } from './support/contract';
import { ASSUMPTION, expect, test } from './support/fixtures';
import { TASKS_DEFAULT_QUERY, type ListArgs } from './support/operations';

test.beforeEach(async ({ api }) => {
  test.skip(!(await api.resetSeed()), 'The service has no seed reset hook (RESET_URL), so exact seed numbers cannot be asserted');
});

async function page(api: Api, user: User, args: ListArgs = {}): Promise<Connection> {
  const connection = expectData<Connection>(await api.listTasks(user, args), 'tasks');
  expectConnectionShape(connection);
  return connection;
}

const ids = (connection: Connection) => connection.edges.map((edge) => edge.node.id);

test('When tenant A admin asks for first=2, then task-01 and task-02, totalCount 7, hasNextPage true (contract example)', async ({ api }) => {
  const connection = await page(api, A_ADMIN, { first: 2 });
  expect(ids(connection)).toEqual(['task-01', 'task-02']);
  expect(connection.totalCount, 'tenant A seed has 7 tasks').toBe(7);
  expect(connection.pageInfo.hasNextPage, '5 more tasks follow the first 2').toBe(true);
});

test('When tenant A walks two at a time, then the seed order is returned and task-07 is skipped', async ({ api }) => {
  const pages: Connection[] = [];
  let after: string | undefined;
  do {
    pages.push(await page(api, A_ADMIN, { first: 2, ...(after ? { after } : {}) }));
    after = pages.at(-1)!.pageInfo.hasNextPage ? pages.at(-1)!.pageInfo.endCursor! : undefined;
  } while (after && pages.length < 10);

  expect(pages.map(ids)).toEqual([['task-01', 'task-02'], ['task-03', 'task-04'], ['task-05', 'task-06'], ['task-08']]);
  expect(pages.map((p) => p.pageInfo.hasNextPage)).toEqual([true, true, true, false]);
  pages.forEach((p) => expect(p.totalCount).toBe(7));
});

test('When first is left out, then all 7 tenant A tasks are returned and there is no next page', async ({ api }) => {
  const connection = expectData<Connection>(await api.execute(A_ADMIN, TASKS_DEFAULT_QUERY), 'tasks');
  expect(ids(connection)).toEqual(seedIdsOf('A'));
  expect(connection.pageInfo.hasNextPage).toBe(false);
});

test('When tenant B lists tasks, then only task-07 is returned', async ({ api }) => {
  const connection = await page(api, B_ADMIN);
  expect(connection.totalCount).toBe(1);
  expect(ids(connection)).toEqual(['task-07']);
  expect(connection.pageInfo.hasNextPage).toBe(false);
});

test('When each seed task is read, then it has its seeded values', async ({ api }) => {
  for (const seed of SEED_TASKS) {
    const reader = seed.tenantId === 'A' ? A_ADMIN : B_ADMIN;
    const task = expectData<Parameters<typeof expectTaskShape>[0]>(await api.getTask(reader, seed.id), 'task');
    expectTaskShape(task);
    expect(task, seed.id).toMatchObject({ ...seed, externalRefs: [] });
  }
});

test('When filtering by state=Open, then task-01, task-06 and task-08 are returned (totalCount 3)', ASSUMPTION, async ({ api }) => {
  const connection = await page(api, A_ADMIN, { filter: { state: 'Open' } });
  expect(connection.totalCount).toBe(3);
  expect(ids(connection)).toEqual(['task-01', 'task-06', 'task-08']);
});

test('When reading past the last page, then hasNextPage is false and the next page is empty', async ({ api }) => {
  const last = await page(api, A_ADMIN, { first: 7 });
  expect(last.pageInfo.hasNextPage, 'tenant A has exactly 7 tasks, so first=7 is the last page').toBe(false);
  const beyond = await page(api, A_ADMIN, { first: PAGE_SIZE_MAX, after: last.pageInfo.endCursor! });
  expect(beyond.edges).toEqual([]);
  expect(beyond.totalCount).toBe(7);
  expect(beyond.pageInfo.hasNextPage).toBe(false);
});

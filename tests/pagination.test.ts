/**
 * tasks(filter, first, after): cursor pagination ordered by createdAt.
 *
 * Most tests are self-contained: they create their own tasks and assert
 * properties that hold however many tasks already exist. The "exact seed"
 * block restores the seed first and asserts the numbers the contract gives.
 */

import { describe, expect, it } from 'vitest';
import { expectConnectionShape, expectData, expectError, ms, type Connection } from './support/assertions';
import { as } from './support/client';
import {
  A_ADMIN,
  A_USER1,
  B_ADMIN,
  BAD_REQUEST,
  PAGE_SIZE_DEFAULT,
  PAGE_SIZE_MAX,
  PAGE_SIZE_MIN,
  SEED_TASKS,
  seedIdsOf,
  type User,
} from './support/contract';
import { listTasks, TASKS_DEFAULT_QUERY, type ListArgs } from './support/operations';
import { newTask, useFreshSeed } from './support/scenarios';

async function page(user: User, args: ListArgs = {}): Promise<Connection> {
  const connection = expectData<Connection>(await listTasks(as(user), args), 'tasks');
  expectConnectionShape(connection);
  return connection;
}

/** Follows endCursor until hasNextPage is false; returns every page. */
async function walk(user: User, first: number, filter?: ListArgs['filter']): Promise<Connection[]> {
  const pages: Connection[] = [];
  let after: string | undefined;
  for (;;) {
    const current = await page(user, { first, ...(after ? { after } : {}), ...(filter ? { filter } : {}) });
    pages.push(current);
    expect(pages.length, 'pagination did not terminate').toBeLessThan(1_000);
    if (!current.pageInfo.hasNextPage) return pages;
    expect(current.edges, 'hasNextPage=true on an empty page').not.toHaveLength(0);
    after = current.pageInfo.endCursor!;
  }
}

const idsOf = (pages: Connection[]) => pages.flatMap((p) => p.edges.map((edge) => edge.node.id));

describe('walking every page', () => {
  it.each([1, 3, 7])('first=%i: each task exactly once, count equals totalCount, createdAt ascending', async (first) => {
    const created = [await newTask(A_USER1), await newTask(A_USER1), await newTask(A_USER1)];
    const pages = await walk(A_ADMIN, first);
    const ids = idsOf(pages);
    const nodes = pages.flatMap((p) => p.edges.map((edge) => edge.node));

    expect(new Set(ids).size, `duplicate ids across pages: ${ids.join(',')}`).toBe(ids.length);
    pages.forEach((p) => expect(p.totalCount, 'totalCount must not depend on the page').toBe(pages[0]!.totalCount));
    expect(ids.length).toBe(pages[0]!.totalCount);
    pages.slice(0, -1).forEach((p) => expect(p.edges).toHaveLength(first));
    expect(pages.at(-1)!.edges.length, 'last page is empty: the page before it claimed hasNextPage=true').toBeGreaterThanOrEqual(1);
    expect(pages.at(-1)!.edges.length).toBeLessThanOrEqual(first);

    expect(ids).toEqual(expect.arrayContaining([...seedIdsOf('A'), ...created.map((t) => t.id)]));
    for (let i = 1; i < nodes.length; i++) {
      expect(ms(nodes[i]!.createdAt), `order broken at ${nodes[i]!.id}`).toBeGreaterThanOrEqual(ms(nodes[i - 1]!.createdAt));
    }
    // Tasks created by this test come last, in creation order.
    expect(ids.slice(-created.length)).toEqual(created.map((t) => t.id));
  });
});

describe('cursor semantics', () => {
  it('after=<cursor> starts with the task right after that cursor', async () => {
    await newTask(A_USER1);
    const reference = await page(A_ADMIN, { first: 4 });
    const fromSecond = await page(A_ADMIN, { first: 2, after: reference.edges[1]!.cursor });
    expect(fromSecond.edges.map((e) => e.node.id)).toEqual(reference.edges.slice(2, 4).map((e) => e.node.id));
  });

  it('pages joined together equal one bigger page', async () => {
    const big = await page(A_ADMIN, { first: 6 });
    const first = await page(A_ADMIN, { first: 3 });
    const second = await page(A_ADMIN, { first: 3, after: first.pageInfo.endCursor! });
    expect(idsOf([first, second])).toEqual(idsOf([big]));
  });

  it('a task created after the walk started appears on a later page, not twice', async () => {
    await newTask(A_USER1);
    const first = await page(A_ADMIN, { first: 2 });
    const late = await newTask(A_USER1);
    const rest = await walk(A_ADMIN, PAGE_SIZE_MAX).then(idsOf);
    const continued: string[] = [];
    let after: string | null = first.pageInfo.endCursor;
    while (after) {
      const next: Connection = await page(A_ADMIN, { first: PAGE_SIZE_MAX, after });
      continued.push(...next.edges.map((e) => e.node.id));
      after = next.pageInfo.hasNextPage ? next.pageInfo.endCursor : null;
    }
    expect([...first.edges.map((e) => e.node.id), ...continued]).toEqual(rest);
    expect(continued.filter((id) => id === late.id)).toHaveLength(1);
  });

  it.each([
    { case: 'garbage', after: 'not-a-cursor!!' },
    { case: 'empty string', after: '' },
  ])('[assumption] invalid cursor ($case) -> BAD_REQUEST', async ({ after }) => {
    expectError(await listTasks(as(A_ADMIN), { first: 2, after }), BAD_REQUEST);
  });
});

describe('first: default 10, allowed 1-50', () => {
  it(`omitting first returns ${PAGE_SIZE_DEFAULT} tasks when more exist`, async () => {
    const current = await page(A_ADMIN, { first: 1 });
    for (let i = current.totalCount; i <= PAGE_SIZE_DEFAULT; i++) await newTask(A_USER1);

    const connection = expectData<Connection>(await as(A_ADMIN).execute(TASKS_DEFAULT_QUERY), 'tasks');
    expectConnectionShape(connection);
    expect(connection.edges).toHaveLength(PAGE_SIZE_DEFAULT);
    expect(connection.pageInfo.hasNextPage).toBe(true);
  });

  it.each([PAGE_SIZE_MIN, PAGE_SIZE_MAX])('first=%i is accepted and caps the page size', async (first) => {
    const connection = await page(A_ADMIN, { first });
    expect(connection.edges.length).toBe(Math.min(first, connection.totalCount));
    expect(connection.pageInfo.hasNextPage).toBe(connection.totalCount > first);
  });

  it.each([
    { case: 'zero', first: 0 },
    { case: 'one above the maximum', first: PAGE_SIZE_MAX + 1 },
    { case: 'negative', first: -1 },
    { case: 'very large', first: 1_000_000 },
  ])('first $case ($first) -> BAD_REQUEST', async ({ first }) => {
    expectError(await listTasks(as(A_ADMIN), { first }), BAD_REQUEST);
  });

  it('first that is not an integer -> BAD_REQUEST', async () => {
    expectError(await listTasks(as(A_ADMIN), { first: 2.5 }), BAD_REQUEST);
  });
});

describe('[assumption] filter by state, category, priority', () => {
  it.each([{ state: 'Open' }, { category: 'REQUEST' }, { priority: 'HIGH' }, { state: 'Open', category: 'BUG' }])(
    'filter %o: every node matches, and walking the pages gives totalCount tasks',
    async (filter) => {
      await newTask(A_USER1, { category: 'BUG', priority: 'HIGH' });
      const pages = await walk(A_ADMIN, 2, filter);
      const nodes = pages.flatMap((p) => p.edges.map((edge) => edge.node));
      nodes.forEach((node) => expect(node).toMatchObject(filter));
      expect(nodes.length).toBe(pages[0]!.totalCount);
    },
  );

  it('invalid filter value -> BAD_REQUEST', async () => {
    expectError(await listTasks(as(A_ADMIN), { filter: { state: 'Closed' } }), BAD_REQUEST);
  });
});

describe('exact seed data (needs the seed reset hook)', () => {
  useFreshSeed();

  it('first=2 as token-a-admin -> task-01, task-02; totalCount 7; hasNextPage true (contract example)', async () => {
    const connection = await page(A_ADMIN, { first: 2 });
    expect(connection.edges.map((edge) => edge.node.id)).toEqual(['task-01', 'task-02']);
    expect(connection.totalCount, 'tenant A seed has 7 tasks').toBe(7);
    expect(connection.pageInfo.hasNextPage, '5 more tasks follow the first 2').toBe(true);
  });

  it('walking tenant A two at a time gives the seed order, task-07 skipped', async () => {
    const pages = await walk(A_ADMIN, 2);
    expect(pages.map((p) => p.edges.map((edge) => edge.node.id))).toEqual([
      ['task-01', 'task-02'],
      ['task-03', 'task-04'],
      ['task-05', 'task-06'],
      ['task-08'],
    ]);
    expect(pages.map((p) => p.pageInfo.hasNextPage)).toEqual([true, true, true, false]);
  });

  it('default page holds all 7 tenant A tasks and no next page', async () => {
    const connection = expectData<Connection>(await as(A_ADMIN).execute(TASKS_DEFAULT_QUERY), 'tasks');
    expect(connection.edges.map((edge) => edge.node.id)).toEqual(seedIdsOf('A'));
    expect(connection.pageInfo.hasNextPage).toBe(false);
  });

  it('tenant B sees exactly one task: task-07', async () => {
    const connection = await page(B_ADMIN);
    expect(connection.totalCount).toBe(1);
    expect(connection.edges.map((edge) => edge.node.id)).toEqual(['task-07']);
    expect(connection.pageInfo.hasNextPage).toBe(false);
  });

  it('every tenant A seed task is returned with its seeded values', async () => {
    const connection = await page(A_ADMIN, { first: PAGE_SIZE_MAX });
    const expected = SEED_TASKS.filter((task) => task.tenantId === 'A');
    expect(connection.edges.map((edge) => edge.node)).toEqual(
      expected.map((seed) => expect.objectContaining({ ...seed, externalRefs: [] })),
    );
  });

  it('[assumption] filter state=Open -> task-01, task-06, task-08 (totalCount counts the filtered set)', async () => {
    const connection = await page(A_ADMIN, { filter: { state: 'Open' } });
    expect(connection.totalCount).toBe(3);
    expect(connection.edges.map((edge) => edge.node.id)).toEqual(['task-01', 'task-06', 'task-08']);
  });

  it('the last page has hasNextPage false and its endCursor leads to an empty page', async () => {
    const last = await page(A_ADMIN, { first: 7 });
    expect(last.pageInfo.hasNextPage, 'tenant A has exactly 7 tasks, so first=7 is the last page').toBe(false);
    const beyond = await page(A_ADMIN, { first: 7, after: last.pageInfo.endCursor! });
    expect(beyond.edges).toEqual([]);
    expect(beyond.totalCount).toBe(7);
    expect(beyond.pageInfo.hasNextPage).toBe(false);
  });
});

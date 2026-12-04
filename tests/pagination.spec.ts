/**
 * tasks(filter, first, after): cursor pagination ordered by createdAt.
 *
 * These tests run in parallel with every other test, which keeps creating
 * tasks. So they assert only what must hold on a live system where tasks are
 * appended at the end of the order while a client pages through:
 * - the pages already seen never change (no duplicates, no gaps)
 * - the last page's totalCount equals the number of tasks walked
 * - each test's own tasks appear once, in creation order
 * Exact seed numbers are asserted in seed-data.spec.ts, which runs alone.
 */

import type { Api } from './support/api';
import { expectConnectionShape, expectData, expectError, ms, type Connection } from './support/assertions';
import { A_ADMIN, A_USER1, B_ADMIN, BAD_REQUEST, PAGE_SIZE_DEFAULT, PAGE_SIZE_MAX, PAGE_SIZE_MIN, seedIdsOf, type User } from './support/contract';
import { ASSUMPTION, expect, test } from './support/fixtures';
import { TASKS_DEFAULT_QUERY, type ListArgs } from './support/operations';

async function page(api: Api, user: User, args: ListArgs = {}): Promise<Connection> {
  const connection = expectData<Connection>(await api.listTasks(user, args), 'tasks');
  expectConnectionShape(connection);
  return connection;
}

/** Follows endCursor from `after` until hasNextPage is false; returns every page. */
async function walk(api: Api, user: User, first: number, options: { filter?: ListArgs['filter']; after?: string } = {}): Promise<Connection[]> {
  const pages: Connection[] = [];
  let after = options.after;
  for (;;) {
    const current = await page(api, user, { first, ...(after ? { after } : {}), ...(options.filter ? { filter: options.filter } : {}) });
    pages.push(current);
    expect(pages.length, 'pagination did not terminate').toBeLessThan(5_000);
    if (!current.pageInfo.hasNextPage) return pages;
    expect(current.edges, 'hasNextPage=true on an empty page').not.toHaveLength(0);
    after = current.pageInfo.endCursor!;
  }
}

const idsOf = (pages: Connection[]) => pages.flatMap((p) => p.edges.map((edge) => edge.node.id));

test.describe('Pagination: walking every page', () => {
  for (const first of [3, 7, PAGE_SIZE_MAX]) {
    test(`When walking with first=${first}, then each task appears once, in createdAt order, and the count equals totalCount`, async ({ api, tasks }) => {
      const created = [await tasks.create(A_USER1), await tasks.create(A_USER1), await tasks.create(A_USER1)];
      const pages = await walk(api, A_ADMIN, first);
      const ids = idsOf(pages);
      const nodes = pages.flatMap((p) => p.edges.map((edge) => edge.node));

      expect(new Set(ids).size, `duplicate ids across pages: ${ids.join(',')}`).toBe(ids.length);
      expect(ids.length, 'tasks walked must equal totalCount on the last page').toBe(pages.at(-1)!.totalCount);
      pages.slice(0, -1).forEach((p, i) => expect(p.edges, `page ${i + 1} is not full`).toHaveLength(first));
      expect(pages.at(-1)!.edges.length, 'last page is empty: the page before it claimed hasNextPage=true').toBeGreaterThanOrEqual(1);

      expect(ids).toEqual(expect.arrayContaining([...seedIdsOf('A'), ...created.map((t) => t.id)]));
      for (let i = 1; i < nodes.length; i++) {
        expect(ms(nodes[i]!.createdAt), `order broken at ${nodes[i]!.id}`).toBeGreaterThanOrEqual(ms(nodes[i - 1]!.createdAt));
      }
      const ownInWalkOrder = ids.filter((id) => created.some((task) => task.id === id));
      expect(ownInWalkOrder, "this test's tasks, in creation order").toEqual(created.map((t) => t.id));
    });
  }

  test('When walking with first=1, then each page holds one task, in seed order', async ({ api }) => {
    const pages: Connection[] = [];
    let after: string | undefined;
    for (let i = 0; i < 4; i++) {
      pages.push(await page(api, A_ADMIN, { first: 1, ...(after ? { after } : {}) }));
      after = pages.at(-1)!.pageInfo.endCursor!;
    }
    pages.forEach((p) => expect(p.edges).toHaveLength(1));
    expect(idsOf(pages), 'the oldest four tenant A tasks').toEqual(seedIdsOf('A').slice(0, 4));
  });
});

test.describe('Pagination: cursors', () => {
  test('When after=<cursor> is sent, then the page starts right after that task', async ({ api }) => {
    const reference = await page(api, A_ADMIN, { first: 4 });
    const fromSecond = await page(api, A_ADMIN, { first: 2, after: reference.edges[1]!.cursor });
    expect(fromSecond.edges.map((e) => e.node.id)).toEqual(reference.edges.slice(2, 4).map((e) => e.node.id));
  });

  test('When two pages of 3 are joined, then they equal one page of 6', async ({ api }) => {
    const big = await page(api, A_ADMIN, { first: 6 });
    const first = await page(api, A_ADMIN, { first: 3 });
    const second = await page(api, A_ADMIN, { first: 3, after: first.pageInfo.endCursor! });
    expect(idsOf([first, second])).toEqual(idsOf([big]));
  });

  test('When a task is created during a walk, then it appears on a later page exactly once', async ({ api, tasks }) => {
    const first = await page(api, A_ADMIN, { first: 2 });
    const late = await tasks.create(A_USER1);
    const rest = idsOf(await walk(api, A_ADMIN, PAGE_SIZE_MAX, { after: first.pageInfo.endCursor! }));
    const all = [...idsOf([first]), ...rest];
    expect(new Set(all).size, 'no task twice across the two parts of the walk').toBe(all.length);
    expect(rest.filter((id) => id === late.id)).toHaveLength(1);
  });

  test("When tenant B pages with a cursor taken from tenant A's list, then only tenant B tasks come back", ASSUMPTION, async ({ api }) => {
    const aPage = await page(api, A_ADMIN, { first: 3 });
    const bPage = await page(api, B_ADMIN, { first: PAGE_SIZE_MAX, after: aPage.pageInfo.endCursor! });
    bPage.edges.forEach((edge) => expect(edge.node.tenantId, `tenant B was shown ${edge.node.id}`).toBe('B'));
  });

  const invalidCursors = [
    { name: 'random text', after: 'not-a-cursor!!' },
    { name: 'an empty string', after: '' },
  ];
  for (const { name, after } of invalidCursors) {
    test(`When the cursor is ${name}, then BAD_REQUEST`, ASSUMPTION, async ({ api }) => {
      expectError(await api.listTasks(A_ADMIN, { first: 2, after }), BAD_REQUEST);
    });
  }
});

test.describe('Pagination: page size (first: default 10, allowed 1-50)', () => {
  test(`When first is left out, then ${PAGE_SIZE_DEFAULT} tasks are returned`, async ({ api, tasks }) => {
    const { totalCount } = await page(api, A_ADMIN, { first: 1 });
    for (let i = totalCount; i <= PAGE_SIZE_DEFAULT; i++) await tasks.create(A_USER1);

    const connection = expectData<Connection>(await api.execute(A_ADMIN, TASKS_DEFAULT_QUERY), 'tasks');
    expectConnectionShape(connection);
    expect(connection.edges).toHaveLength(PAGE_SIZE_DEFAULT);
    expect(connection.pageInfo.hasNextPage).toBe(true);
  });

  for (const first of [PAGE_SIZE_MIN, PAGE_SIZE_MAX]) {
    test(`When first=${first}, then at most ${first} tasks are returned`, async ({ api }) => {
      const connection = await page(api, A_ADMIN, { first });
      expect(connection.edges.length).toBe(Math.min(first, connection.totalCount));
      expect(connection.pageInfo.hasNextPage).toBe(connection.totalCount > first);
    });
  }

  const outOfRange = [
    { name: 'zero', first: 0 },
    { name: 'above the maximum', first: PAGE_SIZE_MAX + 1 },
    { name: 'negative', first: -1 },
    { name: 'very large', first: 1_000_000 },
    { name: 'not a whole number', first: 2.5 },
  ];
  for (const { name, first } of outOfRange) {
    test(`When first is ${name} (${first}), then BAD_REQUEST`, async ({ api }) => {
      expectError(await api.listTasks(A_ADMIN, { first }), BAD_REQUEST);
    });
  }
});

test.describe('Pagination: filter (assumed fields: state, category, priority)', () => {
  // Category and priority never change after creation, so a walk stays
  // consistent while other tests run. State filters are in seed-data.spec.ts.
  const filters = [{ category: 'REQUEST' }, { priority: 'HIGH' }, { category: 'BUG', priority: 'LOW' }];
  for (const filter of filters) {
    test(`When filtering by ${JSON.stringify(filter)}, then every task matches and the count equals totalCount`, ASSUMPTION, async ({ api, tasks }) => {
      const own = await tasks.create(A_USER1, { category: 'REQUEST', priority: 'HIGH' });
      const pages = await walk(api, A_ADMIN, 3, { filter });
      const nodes = pages.flatMap((p) => p.edges.map((edge) => edge.node));
      nodes.forEach((node) => expect(node).toMatchObject(filter));
      expect(nodes.length).toBe(pages.at(-1)!.totalCount);
      const ownMatches = Object.entries(filter).every(([key, value]) => (own as unknown as Record<string, unknown>)[key] === value);
      expect(nodes.some((node) => node.id === own.id)).toBe(ownMatches);
    });
  }

  test('When a filter value is invalid, then BAD_REQUEST', async ({ api }) => {
    expectError(await api.listTasks(A_ADMIN, { filter: { state: 'Closed' } }), BAD_REQUEST);
  });
});

/**
 * createTask: defaults, ownership, validation (name, category, priority,
 * assigneePool) and external-reference uniqueness per tenant.
 */

import { expectData, expectError, expectTaskShape, ms, type TaskDto } from './support/assertions';
import {
  A_ADMIN,
  A_USER1,
  A_USER2,
  A_USER3,
  B_ADMIN,
  BAD_REQUEST,
  CATEGORIES,
  CONFLICT,
  DEFAULT_PRIORITY,
  NAME_MAX_LENGTH,
  PRIORITIES,
} from './support/contract';
import { ASSUMPTION, expect, test } from './support/fixtures';
import type { TaskInput } from './support/operations';
import { uniqueName, uniqueSuffix } from './support/tasks';

const newRef = () => ({ system: 'JIRA', reference: `REF-${uniqueSuffix()}` });

test.describe('createTask: success', () => {
  test('creates an Open task owned by the caller, with contract defaults', async ({ tasks }) => {
    const name = uniqueName('Minimal');
    const task = await tasks.create(A_USER2, { name, category: 'BUG' });

    expectTaskShape(task);
    expect(task).toMatchObject({
      tenantId: 'A',
      name,
      category: 'BUG',
      priority: DEFAULT_PRIORITY,
      state: 'Open',
      createdBy: A_USER2.id,
      assignee: null,
      assigneePool: [],
      externalRefs: [],
      closedAt: null,
    });
    expect(task.id.length).toBeGreaterThan(0);
    expect(task.updatedAt, 'a new task has not been changed yet').toBe(task.createdAt);
  });

  test('stores every provided field', async ({ tasks }) => {
    const refs = [newRef(), { system: 'ZENDESK', reference: `Z-${uniqueSuffix()}` }];
    const task = await tasks.create(A_USER1, {
      name: uniqueName('Full'),
      category: 'REQUEST',
      priority: 'HIGH',
      assigneePool: [A_USER1.id, A_USER3.id],
      externalRefs: refs,
    });
    expect(task).toMatchObject({ category: 'REQUEST', priority: 'HIGH', assigneePool: [A_USER1.id, A_USER3.id], externalRefs: refs });
  });

  for (const category of CATEGORIES) {
    test(`accepts category ${category}`, async ({ tasks }) => {
      expect((await tasks.create(A_USER1, { category })).category).toBe(category);
    });
  }

  for (const priority of PRIORITIES) {
    test(`accepts priority ${priority}`, async ({ tasks }) => {
      expect((await tasks.create(A_USER1, { priority })).priority).toBe(priority);
    });
  }

  test('accepts an admin in the pool (admins are users of the tenant)', async ({ tasks }) => {
    expect((await tasks.create(A_USER1, { assigneePool: [A_ADMIN.id] })).assigneePool).toEqual([A_ADMIN.id]);
  });

  test('gives each task a new id and a createdAt no earlier than the previous one', async ({ tasks }) => {
    const first = await tasks.create(A_USER1);
    const second = await tasks.create(A_USER1);
    expect(second.id).not.toBe(first.id);
    expect(ms(second.createdAt)).toBeGreaterThanOrEqual(ms(first.createdAt));
  });

  test('a tenant B admin creates a task in tenant B', async ({ tasks }) => {
    expect(await tasks.create(B_ADMIN)).toMatchObject({ tenantId: 'B', createdBy: B_ADMIN.id });
  });
});

test.describe('createTask: name boundaries (1-100 characters after trimming)', () => {
  const accepted = [
    { name: '1 character', value: 'x', stored: 'x' },
    { name: `${NAME_MAX_LENGTH} characters`, value: 'n'.repeat(NAME_MAX_LENGTH), stored: 'n'.repeat(NAME_MAX_LENGTH) },
    { name: `${NAME_MAX_LENGTH} characters plus surrounding spaces`, value: `  ${'s'.repeat(NAME_MAX_LENGTH)}  `, stored: 's'.repeat(NAME_MAX_LENGTH) },
    { name: '1 character plus surrounding spaces', value: '   y   ', stored: 'y' },
  ];
  for (const { name, value, stored } of accepted) {
    test(`accepts ${name}`, async ({ tasks }) => {
      await tasks.create(A_USER1, { name: value });
    });

    test(`stores the trimmed name: ${name}`, ASSUMPTION, async ({ tasks }) => {
      expect((await tasks.create(A_USER1, { name: value })).name).toBe(stored);
    });
  }

  const rejected = [
    { name: 'empty', value: '' },
    { name: 'only spaces', value: '     ' },
    { name: 'only whitespace characters', value: ' \t\n ' },
    { name: `${NAME_MAX_LENGTH + 1} characters`, value: 'n'.repeat(NAME_MAX_LENGTH + 1) },
    { name: `${NAME_MAX_LENGTH + 1} characters with surrounding spaces`, value: ` ${'n'.repeat(NAME_MAX_LENGTH + 1)} ` },
  ];
  for (const { name, value } of rejected) {
    test(`rejects ${name} -> BAD_REQUEST`, async ({ api }) => {
      expectError(await api.createTask(A_USER1, { name: value, category: 'BUG' }), BAD_REQUEST);
    });
  }
});

test.describe('createTask: invalid input -> BAD_REQUEST', () => {
  const base = { name: 'Valid name', category: 'BUG' };
  const cases: { name: string; input: TaskInput }[] = [
    { name: 'name missing', input: { category: 'BUG' } },
    { name: 'name null', input: { ...base, name: null } },
    { name: 'name not a string', input: { ...base, name: 42 } },
    { name: 'category missing', input: { name: 'Valid name' } },
    { name: 'category not in enum', input: { ...base, category: 'FEATURE' } },
    { name: 'category in lower case', input: { ...base, category: 'bug' } },
    { name: 'priority not in enum', input: { ...base, priority: 'URGENT' } },
    { name: 'priority in lower case', input: { ...base, priority: 'high' } },
    { name: 'pool has a tenant B user', input: { ...base, assigneePool: [B_ADMIN.id] } },
    { name: 'pool mixes own and tenant B users', input: { ...base, assigneePool: [A_USER1.id, B_ADMIN.id] } },
    { name: 'pool has an unknown user', input: { ...base, assigneePool: ['a-user99'] } },
    { name: 'external ref without reference', input: { ...base, externalRefs: [{ system: 'JIRA' }] } },
  ];
  for (const { name, input } of cases) {
    test(name, async ({ api }) => {
      expectError(await api.createTask(A_USER1, input), BAD_REQUEST);
    });
  }

  test('a rejected create does not add a task', async ({ api, tasks }) => {
    const name = 'n'.repeat(NAME_MAX_LENGTH - 8) + uniqueSuffix() + 'X'; // 101 characters, unique
    expectError(await api.createTask(A_USER1, { name, category: 'BUG' }), BAD_REQUEST);
    const stored = (await tasks.listAll(A_USER1)).filter((task) => task.name === name || task.name.startsWith(name.slice(0, NAME_MAX_LENGTH)));
    expect(stored, 'the rejected task must not exist, not even truncated').toEqual([]);
  });
});

test.describe('createTask: external references are unique per tenant', () => {
  test('the same (system, reference) twice in one tenant -> CONFLICT', async ({ api, tasks }) => {
    const shared = newRef();
    await tasks.create(A_USER1, { externalRefs: [shared] });
    expectError(await api.createTask(A_USER2, { name: uniqueName('Ref copy'), category: 'BUG', externalRefs: [shared] }), CONFLICT);
  });

  test('the conflict also applies when the duplicate is one of several refs', async ({ api, tasks }) => {
    const shared = newRef();
    await tasks.create(A_USER1, { externalRefs: [shared] });
    expectError(await api.createTask(A_USER1, { name: uniqueName('Ref copy'), category: 'BUG', externalRefs: [newRef(), shared] }), CONFLICT);
  });

  test('another tenant may reuse the same pair', async ({ tasks }) => {
    const shared = newRef();
    await tasks.create(A_USER1, { externalRefs: [shared] });
    expect((await tasks.create(B_ADMIN, { externalRefs: [shared] })).externalRefs).toEqual([shared]);
  });

  test('same system with a different reference, or same reference with a different system, is allowed', async ({ tasks }) => {
    const original = newRef();
    await tasks.create(A_USER1, { externalRefs: [original] });
    await tasks.create(A_USER1, { externalRefs: [{ system: original.system, reference: `${original.reference}-2` }] });
    await tasks.create(A_USER1, { externalRefs: [{ system: 'GITHUB', reference: original.reference }] });
  });

  test('the same pair twice inside one request -> CONFLICT', ASSUMPTION, async ({ api }) => {
    const shared = newRef();
    expectError(await api.createTask(A_USER1, { name: uniqueName('Self duplicate'), category: 'BUG', externalRefs: [shared, shared] }), CONFLICT);
  });

  test('a pair held by a Canceled task is still taken', ASSUMPTION, async ({ api, tasks }) => {
    const shared = newRef();
    const owner = await tasks.create(A_USER1, { externalRefs: [shared] });
    await tasks.move(owner, A_USER1, 'CANCEL');
    expectError(await api.createTask(A_USER1, { name: uniqueName('After cancel'), category: 'BUG', externalRefs: [shared] }), CONFLICT);
  });
});

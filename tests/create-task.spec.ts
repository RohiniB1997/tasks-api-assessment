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

test.describe('Create task: valid input', () => {
  test('When only name and category are sent, then an Open task with the default values is created', async ({ tasks }) => {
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

  test('When every field is sent, then every field is stored', async ({ tasks }) => {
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
    test(`When category is ${category}, then the task is created`, async ({ tasks }) => {
      expect((await tasks.create(A_USER1, { category })).category).toBe(category);
    });
  }

  for (const priority of PRIORITIES) {
    test(`When priority is ${priority}, then the task is created`, async ({ tasks }) => {
      expect((await tasks.create(A_USER1, { priority })).priority).toBe(priority);
    });
  }

  test('When the pool includes an admin, then the task is created', async ({ tasks }) => {
    expect((await tasks.create(A_USER1, { assigneePool: [A_ADMIN.id] })).assigneePool).toEqual([A_ADMIN.id]);
  });

  test('When two tasks are created, then each gets a new id and createdAt never goes backwards', async ({ tasks }) => {
    const first = await tasks.create(A_USER1);
    const second = await tasks.create(A_USER1);
    expect(second.id).not.toBe(first.id);
    expect(ms(second.createdAt)).toBeGreaterThanOrEqual(ms(first.createdAt));
  });

  test('When a tenant B admin creates a task, then it belongs to tenant B', async ({ tasks }) => {
    expect(await tasks.create(B_ADMIN)).toMatchObject({ tenantId: 'B', createdBy: B_ADMIN.id });
  });
});

test.describe('Create task: name length (1-100 characters after trimming)', () => {
  const accepted = [
    { name: 'the name is 1 character', value: 'x', stored: 'x' },
    { name: `the name is ${NAME_MAX_LENGTH} characters`, value: 'n'.repeat(NAME_MAX_LENGTH), stored: 'n'.repeat(NAME_MAX_LENGTH) },
    { name: `the name is ${NAME_MAX_LENGTH} characters plus surrounding spaces`, value: `  ${'s'.repeat(NAME_MAX_LENGTH)}  `, stored: 's'.repeat(NAME_MAX_LENGTH) },
    { name: 'the name is 1 character plus surrounding spaces', value: '   y   ', stored: 'y' },
  ];
  for (const { name, value, stored } of accepted) {
    test(`When ${name}, then the task is created`, async ({ tasks }) => {
      await tasks.create(A_USER1, { name: value });
    });

    test(`When ${name}, then the stored name is trimmed`, ASSUMPTION, async ({ tasks }) => {
      expect((await tasks.create(A_USER1, { name: value })).name).toBe(stored);
    });
  }

  const rejected = [
    { name: 'the name is empty', value: '' },
    { name: 'the name is only spaces', value: '     ' },
    { name: 'the name is only whitespace characters', value: ' \t\n ' },
    { name: `the name is ${NAME_MAX_LENGTH + 1} characters`, value: 'n'.repeat(NAME_MAX_LENGTH + 1) },
    { name: `the name is ${NAME_MAX_LENGTH + 1} characters with surrounding spaces`, value: ` ${'n'.repeat(NAME_MAX_LENGTH + 1)} ` },
  ];
  for (const { name, value } of rejected) {
    test(`When ${name}, then BAD_REQUEST`, async ({ api }) => {
      expectError(await api.createTask(A_USER1, { name: value, category: 'BUG' }), BAD_REQUEST);
    });
  }

  // An emoji is 1 character (code point) but 2 UTF-16 units, so a service that
  // counts with JavaScript's string.length would halve the real limit.
  const EMOJI = '\u{1F600}';
  test(`When the name is ${NAME_MAX_LENGTH} emoji (${NAME_MAX_LENGTH * 2} UTF-16 units), then the task is created`, ASSUMPTION, async ({ tasks }) => {
    const name = EMOJI.repeat(NAME_MAX_LENGTH);
    expect((await tasks.create(A_USER1, { name })).name).toBe(name);
  });

  test(`When the name is ${NAME_MAX_LENGTH + 1} emoji, then BAD_REQUEST`, ASSUMPTION, async ({ api }) => {
    expectError(await api.createTask(A_USER1, { name: EMOJI.repeat(NAME_MAX_LENGTH + 1), category: 'BUG' }), BAD_REQUEST);
  });
});

test.describe('Create task: invalid input returns BAD_REQUEST', () => {
  const base = { name: 'Valid name', category: 'BUG' };
  const cases: { name: string; input: TaskInput }[] = [
    { name: 'the name is missing', input: { category: 'BUG' } },
    { name: 'the name is null', input: { ...base, name: null } },
    { name: 'the name is not a string', input: { ...base, name: 42 } },
    { name: 'the category is missing', input: { name: 'Valid name' } },
    { name: 'the category is not in the list', input: { ...base, category: 'FEATURE' } },
    { name: 'the category is in lower case', input: { ...base, category: 'bug' } },
    { name: 'the priority is not in the list', input: { ...base, priority: 'URGENT' } },
    { name: 'the priority is in lower case', input: { ...base, priority: 'high' } },
    { name: 'the pool has a tenant B user', input: { ...base, assigneePool: [B_ADMIN.id] } },
    { name: 'the pool mixes tenant A and tenant B users', input: { ...base, assigneePool: [A_USER1.id, B_ADMIN.id] } },
    { name: 'the pool has an unknown user', input: { ...base, assigneePool: ['a-user99'] } },
    { name: 'an external ref has no reference', input: { ...base, externalRefs: [{ system: 'JIRA' }] } },
  ];
  for (const { name, input } of cases) {
    test(`When ${name}, then BAD_REQUEST`, async ({ api }) => {
      expectError(await api.createTask(A_USER1, input), BAD_REQUEST);
    });
  }

  test('When an external ref has a blank system, then BAD_REQUEST', ASSUMPTION, async ({ api }) => {
    expectError(await api.createTask(A_USER1, { ...base, externalRefs: [{ system: '   ', reference: uniqueSuffix() }] }), BAD_REQUEST);
  });

  test('When a create is rejected, then no task is added', async ({ api, tasks }) => {
    const name = 'n'.repeat(NAME_MAX_LENGTH - 8) + uniqueSuffix() + 'X'; // 101 characters, unique
    expectError(await api.createTask(A_USER1, { name, category: 'BUG' }), BAD_REQUEST);
    const stored = (await tasks.listAll(A_USER1)).filter((task) => task.name === name || task.name.startsWith(name.slice(0, NAME_MAX_LENGTH)));
    expect(stored, 'the rejected task must not exist, not even truncated').toEqual([]);
  });
});

test.describe('Create task: external references are unique per tenant', () => {
  test('When the same (system, reference) is already used in the tenant, then CONFLICT', async ({ api, tasks }) => {
    const shared = newRef();
    await tasks.create(A_USER1, { externalRefs: [shared] });
    expectError(await api.createTask(A_USER2, { name: uniqueName('Ref copy'), category: 'BUG', externalRefs: [shared] }), CONFLICT);
  });

  test('When the duplicate is one of several refs, then CONFLICT', async ({ api, tasks }) => {
    const shared = newRef();
    await tasks.create(A_USER1, { externalRefs: [shared] });
    expectError(await api.createTask(A_USER1, { name: uniqueName('Ref copy'), category: 'BUG', externalRefs: [newRef(), shared] }), CONFLICT);
  });

  test('When another tenant uses the same pair, then the task is created', async ({ tasks }) => {
    const shared = newRef();
    await tasks.create(A_USER1, { externalRefs: [shared] });
    expect((await tasks.create(B_ADMIN, { externalRefs: [shared] })).externalRefs).toEqual([shared]);
  });

  test('When only the system or only the reference matches, then the task is created', async ({ tasks }) => {
    const original = newRef();
    await tasks.create(A_USER1, { externalRefs: [original] });
    await tasks.create(A_USER1, { externalRefs: [{ system: original.system, reference: `${original.reference}-2` }] });
    await tasks.create(A_USER1, { externalRefs: [{ system: 'GITHUB', reference: original.reference }] });
  });

  test('When the same pair appears twice in one request, then CONFLICT', ASSUMPTION, async ({ api }) => {
    const shared = newRef();
    expectError(await api.createTask(A_USER1, { name: uniqueName('Self duplicate'), category: 'BUG', externalRefs: [shared, shared] }), CONFLICT);
  });

  test('When the pair belongs to a Canceled task, then CONFLICT (it stays taken)', ASSUMPTION, async ({ api, tasks }) => {
    const shared = newRef();
    const owner = await tasks.create(A_USER1, { externalRefs: [shared] });
    await tasks.move(owner, A_USER1, 'CANCEL');
    expectError(await api.createTask(A_USER1, { name: uniqueName('After cancel'), category: 'BUG', externalRefs: [shared] }), CONFLICT);
  });
});

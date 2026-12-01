/**
 * createTask: defaults, ownership, validation (name, category, priority,
 * assigneePool) and external-reference uniqueness per tenant.
 */

import { describe, expect, it } from 'vitest';
import { expectData, expectError, expectTaskShape, ms, type Connection, type TaskDto } from './support/assertions';
import { as } from './support/client';
import {
  A_ADMIN,
  A_USER1,
  A_USER2,
  A_USER3,
  B_ADMIN,
  BAD_REQUEST,
  CONFLICT,
  DEFAULT_PRIORITY,
  NAME_MAX_LENGTH,
  PRIORITIES,
  CATEGORIES,
} from './support/contract';
import { createTask, listTasks, type TaskInput } from './support/operations';
import { uniqueName, uniqueSuffix } from './support/scenarios';

const create = async (input: TaskInput, user = A_USER1) => createTask(as(user), input);
const created = async (input: TaskInput, user = A_USER1) => expectData<TaskDto>(await create(input, user), 'createTask');

describe('createTask: success', () => {
  it('creates an Open task owned by the caller, with contract defaults', async () => {
    const name = uniqueName('Minimal');
    const task = await created({ name, category: 'BUG' }, A_USER2);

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

  it('stores every provided field', async () => {
    const refs = [
      { system: 'JIRA', reference: `J-${uniqueSuffix()}` },
      { system: 'ZENDESK', reference: `Z-${uniqueSuffix()}` },
    ];
    const task = await created({
      name: uniqueName('Full'),
      category: 'REQUEST',
      priority: 'HIGH',
      assigneePool: [A_USER1.id, A_USER3.id],
      externalRefs: refs,
    });
    expect(task).toMatchObject({ category: 'REQUEST', priority: 'HIGH', assigneePool: [A_USER1.id, A_USER3.id], externalRefs: refs });
  });

  it.each(CATEGORIES)('accepts category %s', async (category) => {
    expect((await created({ name: uniqueName('Category'), category })).category).toBe(category);
  });

  it.each(PRIORITIES)('accepts priority %s', async (priority) => {
    expect((await created({ name: uniqueName('Priority'), category: 'BUG', priority })).priority).toBe(priority);
  });

  it('accepts an admin in the pool (admins are users of the tenant)', async () => {
    expect((await created({ name: uniqueName('Admin pool'), category: 'BUG', assigneePool: [A_ADMIN.id] })).assigneePool).toEqual([A_ADMIN.id]);
  });

  it('gives each task a new id and a createdAt no earlier than the previous one', async () => {
    const first = await created({ name: uniqueName('First'), category: 'BUG' });
    const second = await created({ name: uniqueName('Second'), category: 'BUG' });
    expect(second.id).not.toBe(first.id);
    expect(ms(second.createdAt)).toBeGreaterThanOrEqual(ms(first.createdAt));
  });

  it('a tenant B admin creates a task in tenant B', async () => {
    const task = await created({ name: uniqueName('B task'), category: 'BUG' }, B_ADMIN);
    expect(task).toMatchObject({ tenantId: 'B', createdBy: B_ADMIN.id });
  });
});

describe('createTask: name boundaries (1-100 characters after trimming)', () => {
  const ok = [
    { case: '1 character', name: 'x', stored: 'x' },
    { case: `${NAME_MAX_LENGTH} characters`, name: 'n'.repeat(NAME_MAX_LENGTH), stored: 'n'.repeat(NAME_MAX_LENGTH) },
    { case: `${NAME_MAX_LENGTH} characters plus surrounding spaces`, name: `  ${'s'.repeat(NAME_MAX_LENGTH)}  `, stored: 's'.repeat(NAME_MAX_LENGTH) },
    { case: '1 character plus surrounding spaces', name: '   y   ', stored: 'y' },
  ];
  it.each(ok)('accepts $case', async ({ name }) => {
    await created({ name, category: 'BUG' });
  });

  it.each(ok)('[assumption] stores the trimmed name: $case', async ({ name, stored }) => {
    expect((await created({ name, category: 'BUG' })).name).toBe(stored);
  });

  it.each([
    { case: 'empty', name: '' },
    { case: 'only spaces', name: '     ' },
    { case: 'only whitespace characters', name: ' \t\n ' },
    { case: `${NAME_MAX_LENGTH + 1} characters`, name: 'n'.repeat(NAME_MAX_LENGTH + 1) },
    { case: `${NAME_MAX_LENGTH + 1} characters with surrounding spaces`, name: ` ${'n'.repeat(NAME_MAX_LENGTH + 1)} ` },
  ])('rejects $case -> BAD_REQUEST', async ({ name }) => {
    expectError(await create({ name, category: 'BUG' }), BAD_REQUEST);
  });
});

describe('createTask: invalid input -> BAD_REQUEST', () => {
  const base = { name: 'Valid name', category: 'BUG' };
  it.each<{ case: string; input: TaskInput }>([
    { case: 'name missing', input: { category: 'BUG' } },
    { case: 'name null', input: { ...base, name: null } },
    { case: 'name not a string', input: { ...base, name: 42 } },
    { case: 'category missing', input: { name: 'Valid name' } },
    { case: 'category not in enum', input: { ...base, category: 'FEATURE' } },
    { case: 'category in lower case', input: { ...base, category: 'bug' } },
    { case: 'priority not in enum', input: { ...base, priority: 'URGENT' } },
    { case: 'priority in lower case', input: { ...base, priority: 'high' } },
    { case: 'pool has a tenant B user', input: { ...base, assigneePool: [B_ADMIN.id] } },
    { case: 'pool mixes own and tenant B users', input: { ...base, assigneePool: [A_USER1.id, B_ADMIN.id] } },
    { case: 'pool has an unknown user', input: { ...base, assigneePool: ['a-user99'] } },
    { case: 'external ref without reference', input: { ...base, externalRefs: [{ system: 'JIRA' }] } },
  ])('$case', async ({ input }) => {
    expectError(await create(input), BAD_REQUEST);
  });

  it('a rejected create does not add a task', async () => {
    const count = async () => expectData<Connection>(await listTasks(as(A_USER1), { first: 1 }), 'tasks').totalCount;
    const before = await count();
    expectError(await create({ name: '', category: 'BUG' }), BAD_REQUEST);
    expect(await count()).toBe(before);
  });
});

describe('createTask: external references are unique per tenant', () => {
  const ref = () => ({ system: 'JIRA', reference: `REF-${uniqueSuffix()}` });

  it('the same (system, reference) twice in one tenant -> CONFLICT', async () => {
    const shared = ref();
    await created({ name: uniqueName('Ref owner'), category: 'BUG', externalRefs: [shared] }, A_USER1);
    expectError(await create({ name: uniqueName('Ref copy'), category: 'BUG', externalRefs: [shared] }, A_USER2), CONFLICT);
  });

  it('the conflict also applies when the duplicate is one of several refs', async () => {
    const shared = ref();
    await created({ name: uniqueName('Ref owner'), category: 'BUG', externalRefs: [shared] });
    expectError(await create({ name: uniqueName('Ref copy'), category: 'BUG', externalRefs: [ref(), shared] }), CONFLICT);
  });

  it('another tenant may reuse the same pair', async () => {
    const shared = ref();
    await created({ name: uniqueName('A owner'), category: 'BUG', externalRefs: [shared] }, A_USER1);
    const task = await created({ name: uniqueName('B reuse'), category: 'BUG', externalRefs: [shared] }, B_ADMIN);
    expect(task.externalRefs).toEqual([shared]);
  });

  it('same system with a different reference, or same reference with a different system, is allowed', async () => {
    const original = ref();
    await created({ name: uniqueName('Original'), category: 'BUG', externalRefs: [original] });
    await created({ name: uniqueName('Other ref'), category: 'BUG', externalRefs: [{ system: original.system, reference: `${original.reference}-2` }] });
    await created({ name: uniqueName('Other system'), category: 'BUG', externalRefs: [{ system: 'GITHUB', reference: original.reference }] });
  });

  it('[assumption] the same pair twice inside one request -> CONFLICT', async () => {
    const shared = ref();
    expectError(await create({ name: uniqueName('Self duplicate'), category: 'BUG', externalRefs: [shared, shared] }), CONFLICT);
  });

  it('[assumption] a pair held by a Canceled task is still taken', async () => {
    const shared = ref();
    const owner = await created({ name: uniqueName('Owner'), category: 'BUG', externalRefs: [shared] }, A_USER1);
    expectData(await as(A_USER1).execute(
      'mutation ($id: ID!) { transitionTask(input: { taskId: $id, event: CANCEL }) { state } }', { id: owner.id }), 'transitionTask');
    expectError(await create({ name: uniqueName('After cancel'), category: 'BUG', externalRefs: [shared] }), CONFLICT);
  });
});

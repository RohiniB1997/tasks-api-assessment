/**
 * Contract-level assertions. They check the transport (status code), the
 * GraphQL envelope (data / errors) and the Task shape, and they branch on
 * extensions.code only, never on message text.
 */

import { expect } from '@playwright/test';
import { describeResponse as describe, type ApiResponse, type ErrorEntry } from './api';
import { CATEGORIES, FINAL_STATES, PRIORITIES, STATES, type ErrorCode, type State } from './contract';
import { TASK_FIELD_NAMES } from './operations';

export interface TaskDto {
  id: string;
  tenantId: string;
  name: string;
  category: string;
  priority: string;
  state: State;
  createdBy: string;
  assignee: string | null;
  assigneePool: string[];
  externalRefs: { system: string; reference: string }[];
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
}

export interface Connection {
  totalCount: number;
  edges: { cursor: string; node: TaskDto }[];
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
}

type Body = { data?: Record<string, unknown> | null; errors?: ErrorEntry[] };

const ISO_8601_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

/** A successful operation: HTTP 200, no errors, data.<operation> present. */
export function expectData<T>(response: ApiResponse, operation: string): T {
  const context = describe(response);
  expect(response.status, context).toBe(200);
  const body = response.body as Body;
  expect(typeof body, context).toBe('object');
  expect(body.errors ?? [], context).toEqual([]);
  expect(typeof body.data, context).toBe('object');
  expect(body.data, context).toHaveProperty(operation);
  return body.data![operation] as T;
}

/**
 * A rule violation: HTTP 200 (GraphQL), data: null, and an errors array whose
 * entries carry a message and extensions.code. Only the code is compared.
 */
export function expectError(response: ApiResponse, code: ErrorCode): void {
  const context = describe(response);
  expect(response.status, `expected HTTP 200 with ${code} in errors. ${context}`).toBe(200);
  const body = response.body as Body;
  expect(typeof body, context).toBe('object');
  expect(body.data, `data must be null on failure. ${context}`).toBeNull();
  expect(Array.isArray(body.errors) && body.errors.length > 0, `errors must be a non-empty array. ${context}`).toBe(true);
  for (const error of body.errors!) {
    expect(typeof error.message, `every error needs a message. ${context}`).toBe('string');
    expect(typeof error.extensions?.code, `every error needs extensions.code. ${context}`).toBe('string');
  }
  expect(body.errors![0]!.extensions!.code, context).toBe(code);
}

/** Non-GraphQL failures: only the status code is contractual. */
export function expectHttpStatus(response: ApiResponse, status: 400 | 401): void {
  expect(response.status, describe(response)).toBe(status);
}

/** Every field of a Task has the type and value range the contract defines. */
export function expectTaskShape(task: TaskDto): void {
  const context = JSON.stringify(task);
  expect(Object.keys(task).sort(), context).toEqual([...TASK_FIELD_NAMES].sort());

  for (const field of ['id', 'tenantId', 'name', 'createdBy'] as const) {
    expect(typeof task[field], `${field} in ${context}`).toBe('string');
  }
  expect(CATEGORIES, context).toContain(task.category);
  expect(PRIORITIES, context).toContain(task.priority);
  expect(STATES, context).toContain(task.state);

  expect(task.assignee === null || typeof task.assignee === 'string', `assignee in ${context}`).toBe(true);
  expect(Array.isArray(task.assigneePool), context).toBe(true);
  task.assigneePool.forEach((userId) => expect(typeof userId, context).toBe('string'));
  expect(Array.isArray(task.externalRefs), context).toBe(true);
  task.externalRefs.forEach((ref) => {
    expect(Object.keys(ref).sort(), context).toEqual(['reference', 'system']);
    expect(typeof ref.system, context).toBe('string');
    expect(typeof ref.reference, context).toBe('string');
  });

  expectTimestamp(task.createdAt, `createdAt in ${context}`);
  expectTimestamp(task.updatedAt, `updatedAt in ${context}`);
  expect(ms(task.updatedAt), `updatedAt before createdAt in ${context}`).toBeGreaterThanOrEqual(ms(task.createdAt));

  // closedAt is set by Done and Canceled and is null otherwise.
  if (FINAL_STATES.includes(task.state)) {
    expectTimestamp(task.closedAt, `closedAt in final state ${context}`);
    expect(ms(task.closedAt!), context).toBeGreaterThanOrEqual(ms(task.createdAt));
  } else {
    expect(task.closedAt, `closedAt must be null in ${task.state}: ${context}`).toBeNull();
  }
}

export function expectConnectionShape(connection: Connection): void {
  const context = JSON.stringify(connection).slice(0, 500);
  expect(Object.keys(connection).sort(), context).toEqual(['edges', 'pageInfo', 'totalCount']);
  expect(Number.isInteger(connection.totalCount) && connection.totalCount >= 0, context).toBe(true);
  expect(typeof connection.pageInfo.hasNextPage, context).toBe('boolean');
  for (const edge of connection.edges) {
    expect(typeof edge.cursor, context).toBe('string');
    expect(edge.cursor.length, context).toBeGreaterThan(0);
    expectTaskShape(edge.node);
  }
  // endCursor points at the last edge of the page.
  const last = connection.edges.at(-1);
  if (last) {
    expect(connection.pageInfo.endCursor, context).toBe(last.cursor);
  }
}

export function ms(timestamp: string): number {
  return Date.parse(timestamp);
}

function expectTimestamp(value: unknown, context: string): void {
  expect(typeof value, context).toBe('string');
  expect(value as string, context).toMatch(ISO_8601_UTC);
  expect(Number.isNaN(Date.parse(value as string)), context).toBe(false);
}

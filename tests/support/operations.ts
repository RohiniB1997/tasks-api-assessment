/**
 * The four API operations as GraphQL documents plus small call helpers.
 * Arguments always travel as variables, the way a real client sends them.
 */

import type { ApiResponse, GraphQLClient } from './client';
import type { Event } from './contract';

export const TASK_FIELDS = `
  id
  tenantId
  name
  category
  priority
  state
  createdBy
  assignee
  assigneePool
  externalRefs { system reference }
  createdAt
  updatedAt
  closedAt
`;

/** Every field the contract lists for a Task, used for exact-key checks. */
export const TASK_FIELD_NAMES = [
  'id',
  'tenantId',
  'name',
  'category',
  'priority',
  'state',
  'createdBy',
  'assignee',
  'assigneePool',
  'externalRefs',
  'createdAt',
  'updatedAt',
  'closedAt',
] as const;

const CONNECTION_FIELDS = `
  totalCount
  edges { cursor node { ${TASK_FIELDS} } }
  pageInfo { hasNextPage endCursor }
`;

export const TASK_QUERY = `query GetTask($id: ID!) { task(id: $id) { ${TASK_FIELDS} } }`;

export const TASKS_QUERY = `
  query ListTasks($filter: TaskFilter, $first: Int, $after: String) {
    tasks(filter: $filter, first: $first, after: $after) { ${CONNECTION_FIELDS} }
  }`;

/** No arguments at all, to exercise the server-side default page size. */
export const TASKS_DEFAULT_QUERY = `query ListTasksDefault { tasks { ${CONNECTION_FIELDS} } }`;

export const CREATE_TASK_MUTATION = `
  mutation CreateTask($input: CreateTaskInput!) { createTask(input: $input) { ${TASK_FIELDS} } }`;

export const TRANSITION_TASK_MUTATION = `
  mutation TransitionTask($input: TransitionTaskInput!) { transitionTask(input: $input) { ${TASK_FIELDS} } }`;

export interface TaskInput {
  name?: unknown;
  category?: unknown;
  priority?: unknown;
  assigneePool?: unknown;
  externalRefs?: unknown;
}

export interface ListArgs {
  first?: unknown;
  after?: unknown;
  filter?: Record<string, unknown>;
}

export const getTask = (client: GraphQLClient, id: string): Promise<ApiResponse> =>
  client.execute(TASK_QUERY, { id });

export const listTasks = (client: GraphQLClient, args: ListArgs = {}): Promise<ApiResponse> =>
  client.execute(TASKS_QUERY, { ...args });

export const createTask = (client: GraphQLClient, input: TaskInput): Promise<ApiResponse> =>
  client.execute(CREATE_TASK_MUTATION, { input });

export const transitionTask = (client: GraphQLClient, taskId: string, event: Event | string): Promise<ApiResponse> =>
  client.execute(TRANSITION_TASK_MUTATION, { input: { taskId, event } });

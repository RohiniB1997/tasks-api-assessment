/**
 * The four API operations as GraphQL documents. Arguments always travel as
 * variables, the way a real client sends them (see Api in api.ts).
 */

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

/** GraphQL layer of the stub: schema, resolvers and response shaping. */

import { readFileSync } from 'node:fs';
import { buildSchema, graphqlSync, type GraphQLError } from 'graphql';
import { ApiError, type CreateTaskInput, type Task, type TaskFilter, type TaskStore, type User } from './domain';

const schema = buildSchema(readFileSync(new URL('./schema.graphql', import.meta.url), 'utf8'));

export interface ErrorEntry {
  message: string;
  extensions: { code: string };
}

export type GraphQLBody = { data: Record<string, unknown> } | { data: null; errors: ErrorEntry[] };

function toIso(moment: Date | null): string | null {
  return moment ? moment.toISOString() : null;
}

function present(task: Task): Record<string, unknown> {
  return {
    id: task.id,
    tenantId: task.tenantId,
    name: task.name,
    category: task.category,
    priority: task.priority,
    state: task.state,
    createdBy: task.createdBy,
    assignee: task.assignee,
    assigneePool: task.assigneePool,
    externalRefs: task.externalRefs,
    createdAt: toIso(task.createdAt),
    updatedAt: toIso(task.updatedAt),
    closedAt: toIso(task.closedAt),
  };
}

/** Root value: graphql-js calls these as (args, context) field resolvers. */
function rootResolvers(store: TaskStore) {
  return {
    task: ({ id }: { id: string }, user: User) => present(store.get(user, id)),

    tasks: (args: { filter?: TaskFilter | null; first?: number | null; after?: string | null }, user: User) => {
      const page = store.list(user, args.filter, args.first, args.after);
      return { ...page, edges: page.edges.map((edge) => ({ cursor: edge.cursor, node: present(edge.node) })) };
    },

    createTask: ({ input }: { input: CreateTaskInput }, user: User) => present(store.create(user, input)),

    transitionTask: ({ input }: { input: { taskId: string; event: string } }, user: User) =>
      present(store.transition(user, input.taskId, input.event)),
  };
}

function toErrorEntry(error: GraphQLError): ErrorEntry {
  const original = error.originalError;
  if (original instanceof ApiError) {
    return { message: original.message, extensions: { code: original.code } };
  }
  // Syntax errors, unknown fields, invalid enum values, wrong variable types:
  // everything GraphQL itself rejects is invalid input.
  return { message: error.message, extensions: { code: 'BAD_REQUEST' } };
}

export function failure(message: string): GraphQLBody {
  return { data: null, errors: [{ message, extensions: { code: 'BAD_REQUEST' } }] };
}

/** Run one GraphQL request and shape the body the way the contract demands. */
export function executeRequest(store: TaskStore, user: User, payload: unknown): GraphQLBody {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return failure('Body must be a JSON object');
  }
  const { query, variables, operationName } = payload as Record<string, unknown>;
  if (typeof query !== 'string') {
    return failure("Body must contain a string 'query'");
  }
  if (variables != null && (typeof variables !== 'object' || Array.isArray(variables))) {
    return failure("'variables' must be a JSON object");
  }

  const result = graphqlSync({
    schema,
    source: query,
    rootValue: rootResolvers(store),
    contextValue: user,
    variableValues: (variables ?? undefined) as Record<string, unknown> | undefined,
    operationName: typeof operationName === 'string' ? operationName : undefined,
  });

  if (result.errors?.length) {
    // Contract: a failure is { data: null, errors: [...] }, never partial data.
    return { data: null, errors: result.errors.map(toErrorEntry) };
  }
  return { data: (result.data ?? {}) as Record<string, unknown> };
}

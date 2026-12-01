/**
 * The API under test, reached through Playwright's APIRequestContext.
 *
 * Api sends requests and hands back status + parsed body. It never
 * interprets them: deciding what a status code or body means is the job of
 * the tests and of assertions.ts.
 */

import type { APIRequestContext } from '@playwright/test';
import { GRAPHQL_URL, REQUEST_TIMEOUT_MS, RESET_URL } from './config';
import type { Event, User } from './contract';
import {
  CREATE_TASK_MUTATION,
  TASK_QUERY,
  TASKS_QUERY,
  TRANSITION_TASK_MUTATION,
  type ListArgs,
  type TaskInput,
} from './operations';

export interface ErrorEntry {
  message?: unknown;
  extensions?: { code?: unknown };
}

export interface ApiResponse {
  status: number;
  /** Parsed JSON body, or undefined when the body is not JSON. */
  body: unknown;
  text: string;
}

/** Short text for assertion messages, so a failure shows what came back. */
export function describeResponse(response: ApiResponse): string {
  return `HTTP ${response.status}: ${response.text.slice(0, 1500)}`;
}

export function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

export class Api {
  constructor(private readonly request: APIRequestContext) {}

  /** Sends a body exactly as given: used for the HTTP 400 / 401 cases. */
  async postRaw(body: string, headers: Record<string, string> = {}): Promise<ApiResponse> {
    const response = await this.request.post(GRAPHQL_URL, {
      // A Buffer goes out byte for byte. A plain string with a JSON content
      // type would be JSON-encoded by Playwright, turning `{bad` into the
      // valid JSON string "{bad" and hiding the malformed-body case.
      data: Buffer.from(body, 'utf8'),
      headers: { 'Content-Type': 'application/json', ...headers },
      timeout: REQUEST_TIMEOUT_MS,
      failOnStatusCode: false,
    });
    const text = await response.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = undefined;
    }
    return { status: response.status(), body: parsed, text };
  }

  /** Sends one GraphQL operation as `user`. */
  execute(user: User, query: string, variables?: Record<string, unknown>): Promise<ApiResponse> {
    return this.postRaw(JSON.stringify(variables ? { query, variables } : { query }), bearer(user.token));
  }

  getTask(user: User, id: unknown): Promise<ApiResponse> {
    return this.execute(user, TASK_QUERY, { id });
  }

  listTasks(user: User, args: ListArgs = {}): Promise<ApiResponse> {
    return this.execute(user, TASKS_QUERY, { ...args });
  }

  createTask(user: User, input: TaskInput): Promise<ApiResponse> {
    return this.execute(user, CREATE_TASK_MUTATION, { input });
  }

  transitionTask(user: User, taskId: string, event: Event | string): Promise<ApiResponse> {
    return this.execute(user, TRANSITION_TASK_MUTATION, { input: { taskId, event } });
  }

  /** Optional test-support hook. Resolves false when the service has none. */
  async resetSeed(): Promise<boolean> {
    if (!RESET_URL) return false;
    try {
      const response = await this.request.post(RESET_URL, { timeout: REQUEST_TIMEOUT_MS, failOnStatusCode: false });
      return response.ok();
    } catch {
      return false;
    }
  }
}

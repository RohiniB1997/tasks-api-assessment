/**
 * Thin HTTP client for the GraphQL endpoint. It never interprets responses:
 * deciding what a status code or body means is the job of the tests.
 */

import { GRAPHQL_URL, REQUEST_TIMEOUT_MS, RESET_URL } from './config';
import type { User } from './contract';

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

export function describe(response: ApiResponse): string {
  return `HTTP ${response.status}: ${response.text.slice(0, 1500)}`;
}

export async function postRaw(body: string, headers: Record<string, string> = {}): Promise<ApiResponse> {
  const response = await fetch(GRAPHQL_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const text = await response.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  return { status: response.status, body: parsed, text };
}

export function bearer(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

/** Sends GraphQL operations as one user. */
export class GraphQLClient {
  constructor(readonly user: User) {}

  execute(query: string, variables?: Record<string, unknown>): Promise<ApiResponse> {
    return postRaw(JSON.stringify(variables ? { query, variables } : { query }), bearer(this.user.token));
  }
}

export const as = (user: User) => new GraphQLClient(user);

/** Ask the service to restore its seed data. Resolves false if unsupported. */
export async function resetService(): Promise<boolean> {
  if (!RESET_URL) return false;
  try {
    const response = await fetch(RESET_URL, { method: 'POST', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    return response.ok;
  } catch {
    return false;
  }
}

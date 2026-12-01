/**
 * Where the suite points. Change API_BASE_URL to run it against another
 * service; nothing else in the suite knows about the stub.
 *
 * Named API_BASE_URL rather than BASE_URL so it cannot clash with the
 * BASE_URL that many build tools set for themselves.
 */

const env = process.env;

export const BASE_URL = (env.API_BASE_URL ?? 'http://127.0.0.1:4000').replace(/\/+$/, '');
export const GRAPHQL_URL = BASE_URL + (env.GRAPHQL_PATH ?? '/graphql');

/**
 * Optional test-support hook that restores the seed data. Only tests that
 * assert exact seed counts need it; they skip when it is empty or missing.
 */
export const RESET_URL = env.RESET_URL ?? `${BASE_URL}/__admin/reset`;

export const REQUEST_TIMEOUT_MS = Number(env.REQUEST_TIMEOUT_MS ?? 10_000);

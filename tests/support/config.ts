/**
 * Where the suite points. Change API_BASE_URL to run it against another
 * service; nothing else in the suite knows about the stub.
 *
 * (Not named BASE_URL: Vite, which Vitest runs on, sets process.env.BASE_URL
 * to "/" inside test workers.)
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

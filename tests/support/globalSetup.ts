/**
 * Fails the run early, with a clear message, when nothing answers at
 * API_BASE_URL. Without this, every test would fail with the same network
 * error.
 */

import { GRAPHQL_URL } from './config';

export default async function checkServiceIsReachable(): Promise<void> {
  try {
    await fetch(GRAPHQL_URL, { method: 'POST', body: '{}', signal: AbortSignal.timeout(5_000) });
  } catch (error) {
    throw new Error(
      `No service answers at ${GRAPHQL_URL}. Start the stub (npm run stub) or set API_BASE_URL. Cause: ${String(error)}`,
    );
  }
}

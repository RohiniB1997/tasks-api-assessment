/**
 * Playwright fixtures for the suite. Every spec imports `test` from here:
 *
 *   test('...', async ({ api, tasks }) => { ... })
 *
 * - api:   the four operations plus raw requests (support/api.ts)
 * - tasks: builders that create tasks and drive them into any state
 *
 * Both wrap Playwright's own `request` fixture, so each test gets its own
 * HTTP context, which is disposed when the test ends.
 */

import { test as base } from '@playwright/test';
import { Api } from './api';
import { Tasks } from './tasks';

interface Fixtures {
  api: Api;
  tasks: Tasks;
}

export const test = base.extend<Fixtures>({
  api: async ({ request }, use) => {
    await use(new Api(request));
  },
  tasks: async ({ api }, use) => {
    await use(new Tasks(api));
  },
});

export { expect } from '@playwright/test';

/** Tag for tests that pin down behaviour the contract does not define. */
export const ASSUMPTION = { tag: '@assumption' };

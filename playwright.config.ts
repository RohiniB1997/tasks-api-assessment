import { defineConfig } from '@playwright/test';
import { BASE_URL } from './tests/support/config';

const reportDir = process.env.REPORT_DIR ?? 'reports/latest';

export default defineConfig({
  testDir: 'tests',
  globalSetup: './tests/support/globalSetup.ts',
  timeout: 30_000,
  forbidOnly: !!process.env.CI,
  // No retries: a retry would hide flakiness. scripts/run-suite.ts compares
  // outcomes across whole runs instead.
  retries: 0,
  workers: Number(process.env.WORKERS ?? 4),
  reporter: [
    ['list'],
    ['junit', { outputFile: `${reportDir}/junit.xml` }],
    ['json', { outputFile: `${reportDir}/results.json` }],
    ['html', { outputFolder: `${reportDir}/html`, open: 'never' }],
  ],
  projects: [
    {
      // Every test that builds its own data. Fully parallel: tests run at the
      // same time in an order nobody controls, which proves they are
      // independent of each other. When they are done, `seed` runs.
      name: 'contract',
      testIgnore: /seed-data\.spec\.ts/,
      fullyParallel: true,
      teardown: 'seed',
    },
    {
      // Exact-seed tests reset shared data, so they run alone and last, as
      // the teardown of `contract`. Unlike a dependency, a teardown still runs
      // when a contract test failed, and --grep filters do not pull the whole
      // contract project back in. The 7 seed tests always run in full.
      name: 'seed',
      testMatch: /seed-data\.spec\.ts/,
      fullyParallel: false,
      workers: 1,
    },
  ],
  // `npx playwright test` on its own starts the stub (or reuses a running
  // one). scripts/run-suite.ts and any real service set API_BASE_URL instead.
  webServer: process.env.API_BASE_URL
    ? undefined
    : { command: 'npm run stub', url: `${BASE_URL}/health`, reuseExistingServer: true, timeout: 30_000 },
});

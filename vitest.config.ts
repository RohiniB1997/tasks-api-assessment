import { defineConfig } from 'vitest/config';

const reportDir = process.env.REPORT_DIR ?? 'reports/latest';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    globalSetup: ['tests/support/globalSetup.ts'],
    // Files share one service. The seed-reset tests would wipe data that a
    // concurrently running file just created, so files run one at a time.
    fileParallelism: false,
    // Random order (new seed each run) proves tests do not depend on each other.
    sequence: { shuffle: true },
    testTimeout: 15_000,
    reporters: ['default', 'junit', 'json'],
    outputFile: {
      junit: `${reportDir}/junit.xml`,
      json: `${reportDir}/results.json`,
    },
  },
});

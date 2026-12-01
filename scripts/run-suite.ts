/**
 * One-command test run: `npm test`.
 *
 *  1. Starts the local stub on a free port, unless API_BASE_URL is set (then
 *     the suite runs against that service and no stub is started).
 *  2. Waits for the service by polling its health URL (no fixed sleeps).
 *  3. Runs the Vitest suite N times (--runs N, default 1), each run in a new
 *     random order, writing JUnit XML + JSON for each run.
 *  4. Writes reports/summary.json: pass/fail/skip counts, durations, the
 *     slowest tests, and any test whose outcome differed between runs (flaky).
 *  5. Exits non-zero if any run had a failure.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const REPORTS = 'reports';
const READY_TIMEOUT_MS = 20_000;

interface AssertionResult {
  fullName: string;
  status: 'passed' | 'failed' | 'pending' | 'skipped' | 'todo';
  duration?: number;
}

interface VitestJson {
  numTotalTests: number;
  numPassedTests: number;
  numFailedTests: number;
  numPendingTests: number;
  numTodoTests: number;
  testResults: { name: string; assertionResults: AssertionResult[] }[];
}

interface RunSummary {
  run: number;
  shuffleSeed: number;
  exitCode: number;
  wallClockSeconds: number;
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  junitReport: string;
  jsonReport: string;
}

// ---------------------------------------------------------------------------
// Service lifecycle
// ---------------------------------------------------------------------------

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      probe.close(() => (typeof address === 'object' && address ? resolve(address.port) : reject(new Error('no port'))));
    });
  });
}

async function waitUntilReady(url: string, stub?: ChildProcess): Promise<void> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  let delayMs = 25;
  while (Date.now() < deadline) {
    if (stub && stub.exitCode !== null) throw new Error(`Stub exited early with code ${stub.exitCode}`);
    try {
      await fetch(url, { signal: AbortSignal.timeout(1_000) });
      return; // any HTTP answer means the server is listening
    } catch {
      // not up yet: poll again with a short, growing back-off
    }
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    delayMs = Math.min(delayMs * 2, 500);
  }
  throw new Error(`Service at ${url} did not become ready within ${READY_TIMEOUT_MS} ms`);
}

async function startStub(): Promise<{ baseUrl: string; process: ChildProcess }> {
  const port = await freePort();
  const child = spawn(process.execPath, ['--import', 'tsx', 'stub/src/server.ts'], {
    env: { ...process.env, PORT: String(port) },
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  const baseUrl = `http://127.0.0.1:${port}`;
  await waitUntilReady(`${baseUrl}/health`, child);
  return { baseUrl, process: child };
}

// ---------------------------------------------------------------------------
// Test runs
// ---------------------------------------------------------------------------

function runVitest(env: NodeJS.ProcessEnv, seed: number): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      ['node_modules/vitest/vitest.mjs', 'run', '--sequence.shuffle', `--sequence.seed=${seed}`],
      { env, stdio: 'inherit' },
    );
    child.on('exit', (code) => resolve(code ?? 1));
  });
}

function readResults(path: string): VitestJson | undefined {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as VitestJson;
  } catch {
    return undefined;
  }
}

function testsOf(results: VitestJson | undefined): AssertionResult[] {
  return results?.testResults.flatMap((file) =>
    file.assertionResults.map((test) => ({ ...test, fullName: `${file.name.replace(/^.*\/tests\//, 'tests/')} > ${test.fullName}` })),
  ) ?? [];
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<number> {
  const { values } = parseArgs({ options: { runs: { type: 'string', default: '1' } } });
  const runs = Math.max(1, Number(values.runs));

  let stub: ChildProcess | undefined;
  let baseUrl = process.env.API_BASE_URL;
  if (baseUrl) {
    console.log(`Running against ${baseUrl} (API_BASE_URL is set; no stub started)`);
    await waitUntilReady(`${baseUrl.replace(/\/+$/, '')}${process.env.GRAPHQL_PATH ?? '/graphql'}`);
  } else {
    ({ baseUrl, process: stub } = await startStub());
    console.log(`Started local stub at ${baseUrl}`);
  }

  try {
    rmSync(join(REPORTS, 'latest'), { recursive: true, force: true });
    const summaries: RunSummary[] = [];
    const outcomes = new Map<string, string[]>();
    const durations = new Map<string, number[]>();
    const suiteStart = performance.now();

    for (let run = 1; run <= runs; run++) {
      const reportDir = runs === 1 ? join(REPORTS, 'latest') : join(REPORTS, 'latest', `run-${run}`);
      mkdirSync(reportDir, { recursive: true });
      const seed = Math.floor(Math.random() * 1_000_000_000);
      console.log(`\n=== Run ${run}/${runs} (shuffle seed ${seed}) ===`);

      const started = performance.now();
      const exitCode = await runVitest({ ...process.env, API_BASE_URL: baseUrl, REPORT_DIR: reportDir }, seed);
      const wallClockSeconds = (performance.now() - started) / 1000;

      const jsonReport = join(reportDir, 'results.json');
      const results = readResults(jsonReport);
      for (const test of testsOf(results)) {
        outcomes.set(test.fullName, [...(outcomes.get(test.fullName) ?? []), test.status]);
        durations.set(test.fullName, [...(durations.get(test.fullName) ?? []), test.duration ?? 0]);
      }
      summaries.push({
        run,
        shuffleSeed: seed,
        exitCode,
        wallClockSeconds: round(wallClockSeconds),
        total: results?.numTotalTests ?? 0,
        passed: results?.numPassedTests ?? 0,
        failed: results ? results.numFailedTests : -1,
        skipped: (results?.numPendingTests ?? 0) + (results?.numTodoTests ?? 0),
        junitReport: join(reportDir, 'junit.xml'),
        jsonReport,
      });
    }

    const flaky = [...outcomes].filter(([, statuses]) => new Set(statuses).size > 1 || statuses.length !== runs);
    const slowest = [...durations]
      .map(([name, list]) => ({ test: name, meanMs: round(list.reduce((a, b) => a + b, 0) / list.length) }))
      .sort((a, b) => b.meanMs - a.meanMs)
      .slice(0, 10);

    const summary = {
      target: baseUrl,
      generatedAt: new Date().toISOString(),
      runs: summaries,
      totalWallClockSeconds: round((performance.now() - suiteStart) / 1000),
      allRunsPassed: summaries.every((s) => s.exitCode === 0),
      flakyTests: flaky.map(([test, statuses]) => ({ test, statuses })),
      flakinessVerdict:
        runs < 2
          ? 'Single run: use `npm run test:repeat` to compare outcomes across runs.'
          : flaky.length === 0
            ? `No flaky tests: all ${outcomes.size} tests had the same outcome in ${runs} runs, each in a different random order.`
            : `${flaky.length} test(s) changed outcome between runs.`,
      slowestTests: slowest,
    };
    writeFileSync(join(REPORTS, 'latest', 'summary.json'), JSON.stringify(summary, null, 2));

    console.log('\n=== Summary ===');
    console.table(summaries.map(({ run, shuffleSeed, total, passed, failed, skipped, wallClockSeconds }) => ({ run, shuffleSeed, total, passed, failed, skipped, seconds: wallClockSeconds })));
    console.log(summary.flakinessVerdict);
    console.log(`Reports: ${join(REPORTS, 'latest')}/`);
    return summary.allRunsPassed ? 0 : 1;
  } finally {
    stub?.kill('SIGTERM');
  }
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error);
    process.exit(2);
  },
);

/**
 * One-command test run: `npm test`.
 *
 *  1. Starts the local stub on a free port, unless API_BASE_URL is set (then
 *     the suite runs against that service and no stub is started).
 *  2. Waits for the service by polling its health URL (no fixed sleeps).
 *  3. Runs the Playwright suite N times (--runs N, default 1) against the same
 *     service, writing JUnit XML, JSON and an HTML report for each run.
 *  4. Writes reports/latest/summary.json: pass/fail/skip counts, durations,
 *     the slowest tests, and any test whose outcome differed between runs.
 *  5. Exits non-zero if any run had a failure.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { readReport } from './playwright-report';

const REPORTS = join('reports', 'latest');
const READY_TIMEOUT_MS = 20_000;
const PLAYWRIGHT_CLI = 'node_modules/@playwright/test/cli.js';

interface RunSummary {
  run: number;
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

export async function waitUntilReady(url: string, stub?: ChildProcess): Promise<void> {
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

function runPlaywright(env: NodeJS.ProcessEnv, extraArgs: string[]): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [PLAYWRIGHT_CLI, 'test', ...extraArgs], { env, stdio: 'inherit' });
    child.on('exit', (code) => resolve(code ?? 1));
  });
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<number> {
  // Arguments after a bare `--` go straight to Playwright, e.g.
  //   npm test -- -- --grep-invert @assumption
  const argv = process.argv.slice(2);
  const split = argv.indexOf('--');
  const ownArgs = split === -1 ? argv : argv.slice(0, split);
  const passThrough = split === -1 ? [] : argv.slice(split + 1);
  const { values } = parseArgs({ args: ownArgs, options: { runs: { type: 'string', default: '1' } } });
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
    rmSync(REPORTS, { recursive: true, force: true });
    const summaries: RunSummary[] = [];
    const outcomes = new Map<string, string[]>();
    const durations = new Map<string, number[]>();
    const suiteStart = performance.now();

    for (let run = 1; run <= runs; run++) {
      const reportDir = runs === 1 ? REPORTS : join(REPORTS, `run-${run}`);
      mkdirSync(reportDir, { recursive: true });
      console.log(`\n=== Run ${run}/${runs} ===`);

      const started = performance.now();
      const exitCode = await runPlaywright({ ...process.env, API_BASE_URL: baseUrl, REPORT_DIR: reportDir }, passThrough);
      const wallClockSeconds = (performance.now() - started) / 1000;

      const jsonReport = join(reportDir, 'results.json');
      const report = readReport(jsonReport);
      for (const test of report?.tests ?? []) {
        outcomes.set(test.name, [...(outcomes.get(test.name) ?? []), test.status]);
        durations.set(test.name, [...(durations.get(test.name) ?? []), test.durationMs]);
      }
      summaries.push({
        run,
        exitCode,
        wallClockSeconds: round(wallClockSeconds),
        total: report?.total ?? 0,
        passed: report?.passed ?? 0,
        failed: report ? report.failed : -1,
        skipped: report?.skipped ?? 0,
        junitReport: join(reportDir, 'junit.xml'),
        jsonReport,
      });
    }

    // A test is flaky if it ever had more than one outcome (across runs, or
    // across --repeat-each copies within a run).
    const flaky = [...outcomes].filter(([, statuses]) => new Set(statuses).size > 1);
    const observationsPerTest = Math.min(...[...outcomes.values()].map((statuses) => statuses.length), Infinity);
    const slowest = [...durations]
      .map(([name, list]) => ({ test: name, meanMs: round(list.reduce((a, b) => a + b, 0) / list.length) }))
      .sort((a, b) => b.meanMs - a.meanMs)
      .slice(0, 10);

    const summary = {
      target: baseUrl,
      generatedAt: new Date().toISOString(),
      workers: Number(process.env.WORKERS ?? 4),
      playwrightArgs: passThrough,
      runs: summaries,
      totalWallClockSeconds: round((performance.now() - suiteStart) / 1000),
      allRunsPassed: summaries.every((s) => s.exitCode === 0),
      flakyTests: flaky.map(([test, statuses]) => ({ test, statuses })),
      flakinessVerdict:
        observationsPerTest < 2
          ? 'Each test ran once: use `npm run test:repeat` or `npm run test:stress` to compare outcomes.'
          : flaky.length === 0
            ? `No flaky tests: all ${outcomes.size} tests had the same outcome every time (${observationsPerTest} executions each, ${process.env.WORKERS ?? 4} parallel workers, one long-running service).`
            : `${flaky.length} test(s) changed outcome between executions.`,
      slowestTests: slowest,
    };
    writeFileSync(join(REPORTS, 'summary.json'), JSON.stringify(summary, null, 2));

    console.log('\n=== Summary ===');
    console.table(summaries.map(({ run, total, passed, failed, skipped, wallClockSeconds }) => ({ run, total, passed, failed, skipped, seconds: wallClockSeconds })));
    console.log(summary.flakinessVerdict);
    console.log(`Reports: ${REPORTS}/ (open the HTML report with: npm run report)`);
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

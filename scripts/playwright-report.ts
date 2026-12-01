/** Reads Playwright's JSON report into a flat list of test outcomes. */

import { readFileSync } from 'node:fs';

export interface TestOutcome {
  /** "file > describe > test [project]" */
  name: string;
  /** passed | failed | timedOut | skipped | interrupted | not run */
  status: string;
  durationMs: number;
}

interface Suite {
  title: string;
  specs?: { title: string; tests: { projectName: string; results: { status: string; duration: number }[] }[] }[];
  suites?: Suite[];
}

interface Report {
  stats: { expected: number; unexpected: number; flaky: number; skipped: number; duration: number };
  suites: Suite[];
}

export interface ReportSummary {
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  flaky: number;
  durationSeconds: number;
  tests: TestOutcome[];
}

function collect(suite: Suite, path: string[], into: TestOutcome[]): void {
  const here = [...path, suite.title];
  for (const spec of suite.specs ?? []) {
    for (const test of spec.tests) {
      const last = test.results.at(-1);
      into.push({
        name: `${[...here, spec.title].join(' > ')} [${test.projectName}]`,
        status: last?.status ?? 'not run',
        durationMs: last?.duration ?? 0,
      });
    }
  }
  for (const child of suite.suites ?? []) collect(child, here, into);
}

export function readReport(path: string): ReportSummary | undefined {
  let report: Report;
  try {
    report = JSON.parse(readFileSync(path, 'utf8')) as Report;
  } catch {
    return undefined;
  }
  const tests: TestOutcome[] = [];
  report.suites.forEach((suite) => collect(suite, [], tests));
  const { expected, unexpected, flaky, skipped, duration } = report.stats;
  return {
    total: expected + unexpected + flaky + skipped,
    passed: expected,
    failed: unexpected,
    skipped,
    flaky,
    durationSeconds: Math.round(duration) / 1000,
    tests,
  };
}

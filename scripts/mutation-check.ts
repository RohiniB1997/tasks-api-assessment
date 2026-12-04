/**
 * Mutation check: `npm run test:mutation`.
 *
 * A suite that passes against a correct stub proves little on its own. This
 * script copies the stub, plants one realistic defect at a time (a broken
 * rule from the contract), starts the broken copy and runs the full suite
 * against it. Every mutant must be "killed", that is, make at least one test
 * fail. A surviving mutant points at a rule the suite does not really check.
 *
 * Writes reports/latest/mutation-check.json and exits non-zero if any mutant
 * survives.
 */

import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { readReport } from './playwright-report';

interface Mutant {
  rule: string;
  file: string;
  from: string;
  to: string;
}

const MUTANTS: Mutant[] = [
  { rule: 'Tenant isolation: task(id) returns another tenant\'s task', file: 'domain.ts', from: "if (!task || task.tenantId !== user.tenantId) {", to: 'if (!task) {' },
  { rule: 'Tenant isolation: tasks lists every tenant', file: 'domain.ts', from: 'task.tenantId === user.tenantId && matchesFilter', to: 'matchesFilter' },
  { rule: 'CLAIM: an admin outside the pool may claim', file: 'domain.ts', from: 'task.assigneePool.includes(user.id);', to: "task.assigneePool.includes(user.id) || user.role === 'admin';" },
  { rule: 'CLAIM: only the first pool member may claim', file: 'domain.ts', from: 'task.assigneePool.includes(user.id);', to: 'task.assigneePool[0] === user.id;' },
  { rule: 'SUBMIT/COMPLETE: any pool member, not only the assignee', file: 'domain.ts', from: 'return task.assignee === user.id;', to: 'return task.assignee === user.id || task.assigneePool.includes(user.id);' },
  { rule: 'CANCEL: any user of the tenant', file: 'domain.ts', from: "return task.createdBy === user.id || user.role === 'admin';", to: 'return true;' },
  { rule: 'Final states: CANCEL allowed from Done', file: 'domain.ts', from: "CANCEL: { from: ['Open', 'InProgress', 'InReview']", to: "CANCEL: { from: ['Open', 'InProgress', 'InReview', 'Done']" },
  {
    rule: 'Order of checks: permission checked before state',
    file: 'domain.ts',
    from: "    if (!rule.from.includes(task.state)) {\n      throw new ApiError('CONFLICT', `${event} is not allowed from state ${task.state}`);\n    }\n    if (!mayPerform(user, task, event)) {\n      throw new ApiError('FORBIDDEN', `Caller may not perform ${event} on this task`);\n    }",
    to: "    if (!mayPerform(user, task, event)) {\n      throw new ApiError('FORBIDDEN', `Caller may not perform ${event} on this task`);\n    }\n    if (!rule.from.includes(task.state)) {\n      throw new ApiError('CONFLICT', `${event} is not allowed from state ${task.state}`);\n    }",
  },
  { rule: 'closedAt: not set when Canceled', file: 'domain.ts', from: 'if (FINAL_STATES.has(rule.to)) {\n      task.closedAt = now;', to: "if (rule.to === 'Done') {\n      task.closedAt = now;" },
  { rule: 'updatedAt: not changed by a transition', file: 'domain.ts', from: '    task.updatedAt = now;\n', to: '\n' },
  { rule: 'Create validation: name length checked before trimming', file: 'domain.ts', from: 'const length = [...trimmed].length;', to: 'const length = [...name].length;' },
  { rule: 'Create validation: pool may name another tenant\'s user', file: 'domain.ts', from: 'if (!member || member.tenantId !== user.tenantId) {', to: 'if (!member) {' },
  { rule: 'Create: default priority is not MEDIUM', file: 'schema.graphql', from: 'priority: Priority = MEDIUM', to: 'priority: Priority = LOW' },
  { rule: 'External refs: unique across all tenants instead of per tenant', file: 'domain.ts', from: 'if (task.tenantId === tenantId) {', to: 'if (task.tenantId) {' },
  { rule: 'External refs: duplicates allowed', file: 'domain.ts', from: "throw new ApiError('CONFLICT', 'External reference already used in this tenant');", to: 'return;' },
  { rule: 'Pagination: hasNextPage off by one', file: 'domain.ts', from: 'hasNextPage: remaining.length > pageSize', to: 'hasNextPage: remaining.length >= pageSize' },
  { rule: 'Pagination: after cursor is inclusive', file: 'domain.ts', from: 'task.sequence > afterSequence', to: 'task.sequence >= afterSequence' },
  { rule: 'Pagination: totalCount counts only the page', file: 'domain.ts', from: 'totalCount: matching.length', to: 'totalCount: page.length' },
  { rule: 'Pagination: first up to 100 accepted', file: 'domain.ts', from: 'const PAGE_SIZE_MAX = 50;', to: 'const PAGE_SIZE_MAX = 100;' },
  { rule: 'Pagination: newest first', file: 'domain.ts', from: '(a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.sequence - b.sequence', to: '(a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.sequence - a.sequence' },
  { rule: 'Responses: failure returns partial data instead of data: null', file: 'graphqlApi.ts', from: 'return { data: null, errors: result.errors.map(toErrorEntry) };', to: 'return { data: {}, errors: result.errors.map(toErrorEntry) };' },
  { rule: 'createTask: name length counted in UTF-16 units, not characters', file: 'domain.ts', from: 'const length = [...trimmed].length;', to: 'const length = trimmed.length;' },
  { rule: 'createTask: blank external ref system accepted', file: 'domain.ts', from: '!system.trim() || !reference.trim()', to: '!system || !reference.trim()' },
  { rule: 'transitionTask: empty taskId treated as an unknown task (NOT_FOUND)', file: 'domain.ts', from: "if (taskId.trim() === '') {\n      throw new ApiError('BAD_REQUEST', 'taskId is required');", to: "if (taskId.trim() === '') {\n      throw new ApiError('NOT_FOUND', 'Task not found');" },
  { rule: 'Responses: the losing check is reported too (two errors)', file: 'graphqlApi.ts', from: 'return { data: null, errors: result.errors.map(toErrorEntry) };', to: "return { data: null, errors: [...result.errors.map(toErrorEntry), { message: 'also', extensions: { code: 'FORBIDDEN' } }] };" },
  { rule: 'Responses: rule violation reported as HTTP 4xx (REST habit)', file: 'server.ts', from: 'sendJson(res, 200, executeRequest(store, user, payload));', to: "const result = executeRequest(store, user, payload);\n  sendJson(res, 'errors' in result ? 422 : 200, result);" },
  { rule: 'Responses: unknown token gets HTTP 200', file: 'server.ts', from: "sendJson(res, 401, errorBody('UNAUTHENTICATED'", to: "sendJson(res, 200, errorBody('UNAUTHENTICATED'" },
  { rule: 'Responses: NOT_FOUND reported as FORBIDDEN for another tenant', file: 'domain.ts', from: "if (!task || task.tenantId !== user.tenantId) {\n      throw new ApiError('NOT_FOUND', 'Task not found');", to: "if (!task) {\n      throw new ApiError('NOT_FOUND', 'Task not found');\n    }\n    if (task.tenantId !== user.tenantId) {\n      throw new ApiError('FORBIDDEN', 'Other tenant');" },
];

const WORK_DIR = '.mutants';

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

async function waitUntilReady(url: string): Promise<void> {
  for (let delayMs = 25, waited = 0; waited < 20_000; waited += delayMs, delayMs = Math.min(delayMs * 2, 500)) {
    try {
      await fetch(url);
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw new Error(`${url} never became ready`);
}

function run(args: string[], env: NodeJS.ProcessEnv): Promise<number> {
  return new Promise((resolve) => {
    spawn(process.execPath, args, { env, stdio: 'ignore' }).on('exit', (code) => resolve(code ?? 1));
  });
}

async function check(mutant: Mutant, index: number) {
  const dir = join(WORK_DIR, `m${index}`);
  rmSync(dir, { recursive: true, force: true });
  cpSync('stub/src', dir, { recursive: true });

  const target = join(dir, mutant.file);
  const source = readFileSync(target, 'utf8');
  if (!source.includes(mutant.from)) throw new Error(`Mutant "${mutant.rule}": pattern not found in ${mutant.file}`);
  writeFileSync(target, source.replace(mutant.from, mutant.to));

  const port = await freePort();
  const stub = spawn(process.execPath, ['--import', 'tsx', join(dir, 'server.ts')], { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
  try {
    const baseUrl = `http://127.0.0.1:${port}`;
    await waitUntilReady(`${baseUrl}/health`);
    const reportDir = join(dir, 'report');
    mkdirSync(reportDir, { recursive: true });
    await run(['node_modules/@playwright/test/cli.js', 'test', '--reporter=json'], { ...process.env, API_BASE_URL: baseUrl, REPORT_DIR: reportDir, PLAYWRIGHT_JSON_OUTPUT_NAME: join(reportDir, 'results.json') });
    const report = readReport(join(reportDir, 'results.json'));
    if (!report) throw new Error(`No report for mutant "${mutant.rule}"`);
    const failing = report.tests.filter((t) => t.status === 'failed' || t.status === 'timedOut').map((t) => t.name);
    return { rule: mutant.rule, killed: failing.length > 0, failingTests: failing.length, examples: failing.slice(0, 3) };
  } finally {
    stub.kill('SIGTERM');
  }
}

async function main(): Promise<number> {
  const results = [];
  for (const [index, mutant] of MUTANTS.entries()) {
    const result = await check(mutant, index);
    console.log(`${result.killed ? 'KILLED  ' : 'SURVIVED'}  ${String(result.failingTests).padStart(3)} failing  ${mutant.rule}`);
    results.push(result);
  }
  rmSync(WORK_DIR, { recursive: true, force: true });

  const survivors = results.filter((r) => !r.killed);
  mkdirSync('reports/latest', { recursive: true });
  writeFileSync('reports/latest/mutation-check.json', JSON.stringify({ mutants: results.length, killed: results.length - survivors.length, results }, null, 2));
  console.log(`\n${results.length - survivors.length}/${results.length} mutants killed. Report: reports/latest/mutation-check.json`);
  return survivors.length === 0 ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error);
    process.exit(2);
  },
);

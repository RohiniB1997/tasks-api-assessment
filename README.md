# Tasks GraphQL API - Technical Assessment

**Candidate:** [Your Name]
**Language and test framework:** TypeScript + Vitest (Node.js 20+)
**Stub tool:** a local Node `http` server running graphql-js (`stub/`)
**Completion Date:** 2026-12-01
**Total Time Spent:** about 30 minutes of wall-clock time in one AI-assisted session, 23:04-23:34 UTC (see [Time Log](#time-log) and [Use of AI Tools](#use-of-ai-tools)). Add your own review time before you submit.

## Approach

The tests are organised by contract area: one file each for transport, `task`,
`createTask`, the workflow, authorization, order of checks, tenant isolation
and pagination. Cases that differ only in input are table-driven
(`it.each`). Tests stay independent because each one **creates the tasks it
changes** through the public API, with unique names and external references.
Seed tasks are only read, or used where a rejected request cannot change them
(for example `Done` task-04). The only tests that need exact seed numbers
restore the seed first through an optional reset hook, and skip when the
service has none. Every expected value comes from `tests/support/contract.ts`,
which copies the rules, users and seed data from the assignment. No expected
value is copied from a response. Vitest runs the tests in a **new random order
every run**, and a mutation check proves the suite catches broken rules.

## Prerequisites

- Node.js 20 or newer (developed on Node 22.23) and npm
- Nothing else: the stub and the suite run from `node_modules`

## How to Run

### Install

```bash
npm ci
```

### Start the stub

```bash
npm run stub
```

It serves `http://127.0.0.1:4000/graphql` (set `PORT` to change the port).
You do **not** need to start it by hand to run the tests: `npm test` starts its
own copy on a free port and stops it afterwards.

### Run the tests

```bash
npm test
```

This one command starts the stub, waits until it answers (polling, no fixed
sleeps), runs the whole suite in random order, writes the reports and exits
non-zero if any test fails (exit code 1; 2 if the run could not start).

Reports go to `reports/latest/`:

| File | Contents |
|---|---|
| `junit.xml` | JUnit XML, one `<testcase>` per test with its time |
| `results.json` | Vitest JSON: every test, status, duration, failure messages |
| `summary.json` | pass/fail/skip counts, wall-clock time, shuffle seed, the 10 slowest tests, and any flaky tests |

Other commands:

| Command | What it does |
|---|---|
| `npm run test:repeat` | Runs the suite 3 times back to back, each in a different random order, against the same stub without resetting it, and lists any test whose outcome changed |
| `npm run test:mutation` | Plants 24 defects in copies of the stub, one at a time, and checks the suite fails for each (about 80 s) |
| `npm run test:only` | Runs Vitest alone against an already running service (default `http://127.0.0.1:4000`) |
| `npm run typecheck` | Type-checks the stub, the tests and the scripts |

### Point the tests at another service

```bash
API_BASE_URL=https://tasks.staging.example.com npm test
```

| Variable | Default | Meaning |
|---|---|---|
| `API_BASE_URL` | `http://127.0.0.1:4000` | Service under test. When set, `npm test` does not start the stub. |
| `GRAPHQL_PATH` | `/graphql` | Path of the GraphQL endpoint |
| `RESET_URL` | `$API_BASE_URL/__admin/reset` | Optional seed-reset hook. Set it to empty (`RESET_URL=`) if the service has none: the 7 exact-seed tests then skip and nothing else changes. |

The variable is `API_BASE_URL`, not `BASE_URL`, because Vite (which Vitest runs
on) sets `BASE_URL=/` inside test workers.

The tests reach the service only over HTTP through `tests/support/config.ts`.
Nothing under `tests/` imports from `stub/`.

To leave out tests that pin down behaviour the contract does not define (see
`FINDINGS.md`), run:

```bash
npx vitest run -t '^(?!.*\[assumption\])'
```

## Results

- **Tests:** 187 passed, 0 failed, 0 skipped (last run of the committed sample report)
- **Execution time:** about 3 s per run (2.6 to 3.2 s wall clock across all recorded runs; the sample runs took 2.71, 2.60 and 2.73 s)
- **Report:** `reports/sample/` holds a 3-run sample: `summary.json` plus `run-1/`, `run-2/`, `run-3/` with `junit.xml` and `results.json` each
- **Repeat runs:** 3 runs back to back with `npm run test:repeat`, each in a different random order, against one stub that was not reset between runs: 187/187 passed every time. Run separately several more times while developing: always green.
- **Flaky tests:** none. How I know:
  1. Every test had the same outcome in 3 runs with 3 different shuffle seeds (`summary.json` → `flakyTests: []`). Data from earlier runs stayed in the stub, so tests do not depend on a clean database.
  2. The design avoids the usual causes. There are no sleeps or timing assumptions: the stub's clock is strictly increasing, so "`updatedAt` moved forward" is deterministic. There is no shared mutable data, because every test makes its own tasks, with unique names and refs. Assertions such as "each task exactly once" and "count equals `totalCount`" hold whatever data other tests have added.
  3. Files run one at a time, so the reset in the exact-seed block cannot wipe a task that another file is still using.
- **Mutation check:** 24 out of 24 planted defects were caught (`npm run test:mutation`).

## Coverage

| Area | Covered | Notes |
|---|---|---|
| task / tasks / createTask / transitionTask | Yes | All four, with full Task shape checks on every returned task (exact keys, types, enums, ISO timestamps, `closedAt` null unless final). Connection shape: `totalCount`, `edges.cursor`, `pageInfo`, and `endCursor` equal to the last edge's cursor. |
| Error codes (BAD_REQUEST, NOT_FOUND, FORBIDDEN, CONFLICT) + HTTP 400 / 401 | Yes | Every error asserts HTTP 200, `data: null`, a non-empty `errors` array and `extensions.code`, never the message text. 401: missing, unknown, empty, scheme-less and wrong-scheme tokens. 400: four malformed bodies. |
| Workflow and authorization | Yes | Full lifecycle with `assignee`, `updatedAt` and `closedAt` at each step. CANCEL from Open, InProgress and InReview, by the creator and by an admin. All 4 events on Done and Canceled. Every wrong-state event. Per event: the right user, the second pool member, a user outside the pool, and an admin. Empty-pool CLAIM. The order of checks, with two rules broken at once. A refused event leaves the task unchanged. |
| Tenant isolation | Yes | `task(id)` both ways, plus a task tenant B just created. `tasks` never lists another tenant's task. All 4 events on another tenant's task give NOT_FOUND and leave it unchanged. The foreign-task response matches the unknown-task response field for field (except the message). `createTask` with a cross-tenant pool. External refs reusable across tenants. |
| Pagination | Yes | Walks every page with `first` 1, 3 and 7: each task exactly once, count equals `totalCount`, `createdAt` ascending, full pages except the last. `after` starts right after the cursor. Pages joined equal one bigger page. A task added mid-walk shows up once. Exact seed pages `[01,02] [03,04] [05,06] [08]`. Default page size 10. Filters. |
| Boundaries | Yes | Name 0, 1, 100 and 101 characters, with and without padding, and whitespace-only. `first` 0, 1, 50, 51, -1, 2.5 and 1,000,000. Final states (every event refused). Last page `hasNextPage=false`, and its `endCursor` leads to an empty page. |

## Project layout

```
stub/src/            the API stub (not imported by the tests)
  schema.graphql     GraphQL SDL written from the contract
  domain.ts          users, seed, workflow table, validation, tenant scoping
  graphqlApi.ts      resolvers; maps rule violations to extensions.code
  server.ts          HTTP: 401 / 400 / 200, /health, /__admin/reset
tests/
  support/           config, contract facts, HTTP client, operations,
                     assertions, scenario builders
  *.test.ts          one file per contract area
scripts/
  run-suite.ts       the one-command runner and metrics
  mutation-check.ts  plants defects in stub copies, checks the suite fails
reports/sample/      committed sample report from a real 3-run execution
FINDINGS.md          contract problems, questions, assumptions
IMPROVEMENTS.md      suggestions for the service team
```

## Time Log

Measured from the commit timestamps of this repository (2026-12-01, UTC). The
work was done in one Claude Code session, so the times show AI-assisted
build time, not time spent typing by hand.

| Activity | Time |
|---|---|
| Reading the contract and planning | 3 min |
| Stub (first draft in Python 23:06-23:11, rebuilt in TypeScript 23:11-23:15) | 9 min |
| Tests | 4 min |
| Runner and report (incl. repeat runs and mutation check) | 5 min |
| Findings and write-up | 9 min |
| **Total** | **about 30 min** |

## Use of AI Tools

Claude Code (Anthropic) did most of the work, given the assignment and the
submission guidelines. It read the contract, designed the layout, wrote the
stub, the tests, the runner, the mutation check and these documents, ran
everything, and committed in steps.

Things it got wrong and corrected:
- **`BASE_URL` clash.** The first full run failed 180 of 187 tests with
  `Failed to parse URL from /graphql`. Vite sets `process.env.BASE_URL = "/"`
  inside test workers, which overrode the suite's setting. The variable is now
  `API_BASE_URL`.
- **GraphQL failure envelope.** graphql-js returns `data: { task: null }` on a
  field error, not the `data: null` the contract requires. The stub now forces
  `data: null`, and the mismatch became finding F1.
- **Language.** The first stub was written in Python. The language was then
  switched to TypeScript, and the stub was rebuilt with the same design (the
  switch is visible in the commit history).

## What I Would Do Next

- **Concurrency tests:** two pool members claiming at the same moment, and
  parallel creates with the same external reference. Exactly one should succeed
  and the other get `CONFLICT` (FINDINGS Q19).
- **Unicode name lengths:** test emoji and combining characters at the
  100-character boundary once the counting rule is settled (Q7).
- **Run against a real service in CI:** a GitHub Actions job running
  `npm ci && npm test` with `API_BASE_URL` pointing at staging, publishing
  `junit.xml` as a check, plus a nightly `test:repeat` to track flakiness over
  time.
- **Schema contract test:** an introspection query compared against
  `stub/src/schema.graphql`, to catch schema drift between the real service and
  the stub.

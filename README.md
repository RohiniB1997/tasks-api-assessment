# Tasks GraphQL API - Technical Assessment

**Candidate:** Rohini Balasubramanian
**Language and test framework:** TypeScript + Playwright Test (API testing with the `request` fixture, no browser)
**Stub tool:** a local Node `http` server running graphql-js (`stub/`)
**Completion Date:** 2026-12-02
**Total Time Spent:** about 1 h 40 min of wall-clock time, 2026-12-01 23:04 to 2026-12-02 00:45 UTC, working with an AI assistant (see [Time Log](#time-log) and [Use of AI Tools](#use-of-ai-tools))

## Approach

The tests are organised by contract area: one Playwright spec each for
transport, `task`, `createTask`, the workflow, authorization, order of checks,
tenant isolation and pagination. Cases that differ only in input are
table-driven (a loop of `test(...)` over a case table). Tests stay independent
because each one **creates the tasks it changes** through the public API, with
unique names and external references. Seed tasks are only read, or used where
a rejected request cannot change them (for example `Done` task-04). This lets
Playwright run the whole suite **fully parallel on 4 workers**, in an order
nobody controls. The 7 tests that need exact seed numbers live in their own
spec, which restores the seed and runs alone after everything else. Every
expected value comes from `tests/support/contract.ts`, which copies the rules,
users and seed data from the assignment. No expected value is copied from a
response. A mutation check proves the suite catches broken rules.

**Test names.** Every test reads as one rule: `When <situation>, then <result>`,
grouped under a short heading for the area. For example, under
`Tenant isolation: changing another tenant's tasks`:
`When another tenant's admin sends CANCEL, then NOT_FOUND and the task is unchanged`.
A failing line in the report therefore says which rule broke.

**Test data setup and teardown.** *Setup:* every test builds its own data
through the API in its own body (the `tasks` fixture creates a task and drives
it into the state it needs), with unique names and external references.
*Teardown:* the contract has no delete operation, so tests cannot remove what
they create. Instead, no test depends on what is left behind: assertions only
concern the test's own tasks, or properties that hold however many other tasks
exist. Each `npm test` starts a fresh in-memory stub and throws it away at the
end, and the seed-data tests restore the seed through the reset hook before
each test. Playwright disposes each test's HTTP context when the test ends.

## Prerequisites

- Node.js 20 or newer (developed on Node 22.23) and npm
- Nothing else. The tests use Playwright's HTTP client only, so there is **no
  need to run `npx playwright install`** (no browsers are used).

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
own copy on a free port and stops it afterwards. `npx playwright test` on its
own also starts the stub (or reuses one already running on port 4000).

### Run the tests

```bash
npm test
```

This one command starts the stub, waits until it answers (polling, no fixed
sleeps), runs the whole suite, writes the reports and exits non-zero if any
test fails (exit code 1; 2 if the run could not start).

Reports go to `reports/latest/`:

| File | Contents |
|---|---|
| `junit.xml` | JUnit XML, one `<testcase>` per test with its time |
| `results.json` | Playwright JSON: every test, status, duration, failure messages |
| `html/` | Playwright HTML report. Open it with `npm run report`. |
| `summary.json` | pass/fail/skip counts, wall-clock time, the 10 slowest tests, and any flaky tests |

Other commands:

| Command | What it does |
|---|---|
| `npm run test:repeat` | Runs the suite 3 times back to back against one stub and lists any test whose outcome changed |
| `npm run test:stress` | Runs every contract test 5 times at once on 8 workers (915 executions), while data piles up, and lists any test whose outcome changed |
| `npm run test:mutation` | Plants 25 defects in copies of the stub, one at a time, and checks the suite fails for each (about 2 min) |
| `npm run test:only` | `playwright test` on its own (starts or reuses the stub on port 4000) |
| `npm run report` | Opens the HTML report of the last run |
| `npm run typecheck` | Type-checks the stub, the tests and the scripts |

Extra Playwright options go after `-- --`. For example, to leave out the tests
that pin down behaviour the contract does not define (see `FINDINGS.md`). The
filter applies to the contract tests; the 7 seed-data tests always run in full.

```bash
npm test -- -- --grep-invert @assumption
```

### Point the tests at another service

```bash
API_BASE_URL=https://tasks.staging.example.com npm test
```

| Variable | Default | Meaning |
|---|---|---|
| `API_BASE_URL` | `http://127.0.0.1:4000` | Service under test. When set, no stub is started. |
| `GRAPHQL_PATH` | `/graphql` | Path of the GraphQL endpoint |
| `RESET_URL` | `$API_BASE_URL/__admin/reset` | Optional seed-reset hook. Set it to empty (`RESET_URL=`) if the service has none: the 7 exact-seed tests then skip and nothing else changes. |
| `WORKERS` | `4` | Parallel Playwright workers |

The tests reach the service only over HTTP through `tests/support/config.ts`.
Nothing under `tests/` imports from `stub/`.

### Running in VS Code

1. Run `npm ci` once. Until then VS Code underlines every
   `import ... from '@playwright/test'`, because `node_modules/` is not in Git.
2. Install the **Playwright Test for VS Code** extension (`ms-playwright.playwright`).
3. Open the **Testing** panel (flask icon). Every test appears there, with a
   ▶ button next to it, and also in the editor gutter of each spec file. The
   extension starts the stub by itself through `webServer` in
   `playwright.config.ts`.

## Results

- **Tests:** 190 passed, 0 failed, 0 skipped (each of the 3 runs in the committed sample report)
- **Execution time:** about 4.3 s per run (4.30 to 4.37 s wall clock in the sample, including the stub's start-up; about 3.6 s of Playwright time). Per-test times are in `junit.xml`, and the 10 slowest are in `summary.json`.
- **Report:** `reports/sample/` holds a 3-run sample: `summary.json` plus `run-1/`, `run-2/`, `run-3/` with `junit.xml` and `results.json` each
- **Repeat runs:** 3 runs back to back with `npm run test:repeat`: 190/190 passed every time. Also `npm run test:stress`: 915 executions (183 contract tests × 5) on 8 workers, all passed.
- **Flaky tests:** none. How I know:
  1. Same outcome for every test in 3 full runs (`summary.json` → `flakyTests: []`).
  2. Same outcome in all 5 copies of every contract test under `test:stress`. Here 8 workers run the copies at the same time and keep adding tasks, so a test that relied on order, timing or a clean database would fail at least once.
  3. The design avoids the usual causes. There are no sleeps. The stub's clock is strictly increasing, so "`updatedAt` moved forward" is deterministic. Every test makes its own tasks with unique names and refs. The pagination tests assert only what must hold while other tests are adding tasks: no task twice, the last page's `totalCount` equals the number walked, and each test's own tasks appear in creation order. The seed-reset tests run alone, after all other tests.
- **Mutation check:** 25 out of 25 planted defects were caught (`npm run test:mutation`).

## Coverage

| Area | Covered | Notes |
|---|---|---|
| task / tasks / createTask / transitionTask | Yes | All four, with full Task shape checks on every returned task (exact keys, types, enums, ISO timestamps, `closedAt` null unless final). Connection shape: `totalCount`, `edges.cursor`, `pageInfo`, and `endCursor` equal to the last edge's cursor. |
| Error codes (BAD_REQUEST, NOT_FOUND, FORBIDDEN, CONFLICT) + HTTP 400 / 401 | Yes | Every error asserts HTTP 200, `data: null`, a non-empty `errors` array and `extensions.code`, never the message text. 401: missing, unknown, empty, scheme-less and wrong-scheme tokens. 400: four malformed bodies, sent byte for byte. |
| Workflow and authorization | Yes | Full lifecycle with `assignee`, `updatedAt` and `closedAt` at each step. CANCEL from Open, InProgress and InReview, by the creator and by an admin. All 4 events on Done and Canceled. Every wrong-state event. Per event: the right user, the second pool member, a user outside the pool, and an admin (for CANCEL, in each of its three states). The assignee who is not the creator may not CANCEL. Empty-pool CLAIM. The order of checks, with two rules broken at once. Beyond the assignment: when several rules are broken, only the winning error is returned (one entry in `errors`). A refused event leaves the task unchanged. |
| Tenant isolation | Yes | `task(id)` both ways, plus a task tenant B just created. `tasks` never lists another tenant's task. All 4 events on another tenant's task give NOT_FOUND and leave it unchanged. The foreign-task response matches the unknown-task response field for field (except the message). `createTask` with a cross-tenant pool. External refs reusable across tenants. |
| Pagination | Yes | Walks every page with `first` 3, 7 and 50: each task exactly once, count equals `totalCount`, `createdAt` ascending, full pages except the last. `after` starts right after the cursor. Pages joined equal one bigger page. A task added mid-walk shows up once. Exact seed pages `[01,02] [03,04] [05,06] [08]`. Default page size 10. Filters. |
| Boundaries | Yes | Name 0, 1, 100 and 101 characters, with and without padding, and whitespace-only. `first` 0, 1, 50, 51, -1, 2.5 and 1,000,000. Final states (every event refused). Last page `hasNextPage=false`, and its `endCursor` leads to an empty page. |

## Project layout

```
stub/src/              the API stub (not imported by the tests)
  schema.graphql       GraphQL SDL written from the contract
  domain.ts            users, seed, workflow table, validation, tenant scoping
  graphqlApi.ts        resolvers; maps rule violations to extensions.code
  server.ts            HTTP: 401 / 400 / 200, /health, /__admin/reset
tests/
  support/
    config.ts          API_BASE_URL and friends: the only link to the service
    contract.ts        rules, users and seed data copied from the assignment
    fixtures.ts        Playwright fixtures `api` and `tasks`, and the @assumption tag
    api.ts             the four operations over Playwright's APIRequestContext
    tasks.ts           builders: create a task, drive it into any state
    assertions.ts      expectData / expectError / Task and connection shape
    operations.ts      GraphQL documents
  *.spec.ts            one spec per contract area; seed-data.spec.ts runs last
playwright.config.ts   projects `contract` (parallel) and `seed` (its teardown: alone, after)
scripts/
  run-suite.ts         the one-command runner and metrics
  mutation-check.ts    plants defects in stub copies, checks the suite fails
reports/sample/        committed sample report from a real 3-run execution
.claude/skills/write-api-test/SKILL.md   how to write a new test (Claude Code: /write-api-test)
FINDINGS.md            contract problems, questions, assumptions
IMPROVEMENTS.md        suggestions for the service team
```

## Time Log

Measured from the commit timestamps of this repository (UTC). The work was
done with an AI assistant (Claude Code), so these are wall-clock times of
AI-assisted work, including reviewing and questioning its output, not time
spent typing everything by hand.

| Activity | Time |
|---|---|
| Reading the contract and planning | 5 min |
| Stub (first draft in Python, rebuilt in TypeScript) | 10 min |
| Tests (first in Vitest, then moved to Playwright) | 25 min |
| Runner and report (incl. repeat, stress and mutation runs) | 15 min |
| Findings and write-up (incl. a final review against the brief) | 45 min |
| **Total** | **about 1 h 40 min** |

## Use of AI Tools

Claude Code (Anthropic) did most of the work, given the assignment and the
submission guidelines. It read the contract, designed the layout, wrote the
stub, the tests, the runner, the mutation check and these documents, ran
everything, and committed in steps.

Things it got wrong and corrected:
- **Malformed bodies were not malformed.** After the move to Playwright, the
  four HTTP 400 tests failed with HTTP 200. With a JSON content type,
  Playwright's `request.post` JSON-encodes a string body, so `{bad` went out as
  the valid JSON string `"{bad"`. Raw bodies are now sent as a `Buffer`.
- **`BASE_URL` clash** (Vitest version). The first full run failed 180 of 187
  tests with `Failed to parse URL from /graphql`, because Vite sets
  `BASE_URL=/` in test workers. The setting is now `API_BASE_URL`.
- **Filters pulled every test back in.** The `seed` project first depended
  on `contract`. Playwright always runs a dependency project in full, so
  `--grep-invert @assumption` ran 185 tests instead of about 172, and one
  failing contract test would have skipped the seed tests. `seed` is now the
  teardown of `contract`. It still runs last, it also runs after failures, and
  filters work.
- **Overstated flakiness evidence.** The first Playwright summary said the
  repeat runs did not reset the data, but the seed tests reset it at the end of
  each run. The wording was corrected, and `test:stress` was added to give real
  evidence under piling-up data and parallel load.
- **GraphQL failure envelope.** graphql-js returns `data: { task: null }` on a
  field error, not the `data: null` the contract requires. The stub now forces
  `data: null`, and the mismatch became finding F1.
- **A gap found in the final review.** Checking the suite against the brief
  line by line showed that CANCEL had no test for "a user outside the pool"
  (someone who is neither the creator, nor an admin, nor in the pool). Three
  tests were added, one per cancelable state. The same review added request
  bodies to every reproduction step in `FINDINGS.md`.
- **Language and framework.** The first stub was written in Python, then the
  project moved to TypeScript + Vitest, then the tests moved to Playwright. All
  of this was on request, and the history shows each step.

## What I Would Do Next

- **Concurrency tests:** two pool members claiming at the same moment, and
  parallel creates with the same external reference. Exactly one should succeed
  and the other get `CONFLICT` (FINDINGS Q19).
- **Unicode name lengths:** test emoji and combining characters at the
  100-character boundary once the counting rule is settled (Q7).
- **Run against a real service in CI:** a GitHub Actions job running
  `npm ci && npm test` with `API_BASE_URL` pointing at staging, publishing
  `junit.xml` as a check, plus a nightly `test:stress` to track flakiness over
  time.
- **Schema contract test:** an introspection query compared against
  `stub/src/schema.graphql`, to catch schema drift between the real service and
  the stub.

# Tasks GraphQL API - Technical Assessment

**Candidate:** Rohini Balasubramanian
**Language and test framework:** TypeScript + Playwright Test (API testing with the `request` fixture, no browser)
**Stub tool:** a local Node `http` server running graphql-js (`stub/`)
**Completion Date:** 2026-12-02
**Total Time Spent:** 2 h 15 min, pair programming with an AI assistant (see [Time Log](#time-log) and [Use of AI Tools](#use-of-ai-tools))

## Approach

- The tests are organised as one Playwright spec per contract area (transport, `task`, `createTask`, workflow, authorization, order of checks, tenant isolation, pagination), and every test reads as one rule, `When <situation>, then <result>`, under a short area heading, with table-driven cases where only the input changes.
- Tests stay independent because each one creates the tasks it needs through the API (the `tasks` fixture), with unique names and refs, so the suite runs fully parallel on 4 workers in any order; seed tasks are only read, and the 7 exact-seed tests restore the seed and run alone, last.
- For teardown, the contract has no delete, so no test relies on a clean database, and each `npm test` starts a fresh in-memory stub and discards it at the end.
- Every expected value comes from `tests/support/contract.ts`, which copies the rules, users and seed data from the assignment, never from a response, and behaviour the contract leaves open is tagged `@assumption` and listed in `FINDINGS.md`.
- A mutation check plants 28 defects in the stub and the suite catches all of them; beyond the assignment, a test checks that only the winning error is returned, and a `/write-api-test` skill (`.claude/skills/write-api-test/SKILL.md`) shows the next person how to add a test.

## Prerequisites

- Node.js 20 or newer (developed on Node 22.23) and npm. Check with `node -v`.
  On an older Node, `npm test` fails with
  `does not provide an export named 'parseArgs'`: install Node 22 from
  [nodejs.org](https://nodejs.org) or with `brew install node@22`.
- Nothing else. The tests use Playwright's HTTP client only, so there is **no
  need to run `npx playwright install`** (no browsers are used).

## How to Run

### Install

```bash
git clone https://github.com/RohiniB1997/tasks-api-assessment.git
```

```bash
cd tasks-api-assessment
```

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
| `npm run test:stress` | Runs every contract test 5 times at once on 8 workers (945 executions), while data piles up, and lists any test whose outcome changed |
| `npm run test:mutation` | Plants 28 defects in copies of the stub, one at a time, and checks the suite fails for each (about 2 min) |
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

- **Tests:** 196 passed, 0 failed, 0 skipped (each of the 3 runs in the committed sample report)
- **Execution time:** about 5 s per run (4.93 to 5.23 s wall clock in the sample, including the stub's start-up; about 4.1 s of Playwright time). Per-test times are in `junit.xml`, and the 10 slowest are in `summary.json`.
- **Run on my own machine:** a fresh `npm test` on my MacBook (macOS, Node 22), before the last 6 edge-case tests were added: 190 passed, 0 failed, 0 skipped, 8.9 s wall clock. The timings above are from the sample report run on a Linux machine, so speed depends on the machine; the outcome does not.

  ![npm test on my MacBook: 190 passed, 0 failed, 0 skipped, 8.9 s](reports/sample/local-run-macbook.png)

- **Report:** `reports/sample/` holds a 3-run sample: `summary.json` plus `run-1/`, `run-2/`, `run-3/` with `junit.xml` and `results.json` each
- **Repeat runs:** 3 runs back to back with `npm run test:repeat`: 196/196 passed every time. Also `npm run test:stress`: 945 executions (189 contract tests × 5) on 8 workers, all passed.
- **Flaky tests:** none. How I know:
  1. Same outcome for every test in 3 full runs (`summary.json` → `flakyTests: []`).
  2. Same outcome in all 5 copies of every contract test under `test:stress`. Here 8 workers run the copies at the same time and keep adding tasks, so a test that relied on order, timing or a clean database would fail at least once.
  3. The design avoids the usual causes. There are no sleeps. The stub's clock is strictly increasing, so "`updatedAt` moved forward" is deterministic. Every test makes its own tasks with unique names and refs. The pagination tests assert only what must hold while other tests are adding tasks: no task twice, the last page's `totalCount` equals the number walked, and each test's own tasks appear in creation order. The seed-reset tests run alone, after all other tests.
- **Mutation check:** 28 out of 28 planted defects were caught (`npm run test:mutation`).

## Coverage

| Area | Covered | Notes |
|---|---|---|
| task / tasks / createTask / transitionTask | Yes | All four, with full Task shape checks on every returned task (exact keys, types, enums, ISO timestamps, `closedAt` null unless final). Connection shape: `totalCount`, `edges.cursor`, `pageInfo`, and `endCursor` equal to the last edge's cursor. |
| Error codes (BAD_REQUEST, NOT_FOUND, FORBIDDEN, CONFLICT) + HTTP 400 / 401 | Yes | Every error asserts HTTP 200, `data: null`, a non-empty `errors` array and `extensions.code`, never the message text. 401: missing, unknown, empty, scheme-less and wrong-scheme tokens. 400: four malformed bodies, sent byte for byte. |
| Workflow and authorization | Yes | Full lifecycle with `assignee`, `updatedAt` and `closedAt` at each step. CANCEL from Open, InProgress and InReview, by the creator and by an admin. All 4 events on Done and Canceled. Every wrong-state event. Per event: the right user, the second pool member, a user outside the pool, and an admin (for CANCEL, in each of its three states). The assignee who is not the creator may not CANCEL. Empty-pool CLAIM. The order of checks, with two rules broken at once. Beyond the assignment: when several rules are broken, only the winning error is returned (one entry in `errors`). A refused event leaves the task unchanged. Two simultaneous CLAIMs: exactly one wins. |
| Tenant isolation | Yes | `task(id)` both ways, plus a task tenant B just created. `tasks` never lists another tenant's task. All 4 events on another tenant's task give NOT_FOUND and leave it unchanged. The foreign-task response matches the unknown-task response field for field (except the message). `createTask` with a cross-tenant pool. External refs reusable across tenants. A cursor taken from tenant A's list shows tenant B only its own tasks. |
| Pagination | Yes | Walks every page with `first` 3, 7 and 50: each task exactly once, count equals `totalCount`, `createdAt` ascending, full pages except the last. `after` starts right after the cursor. Pages joined equal one bigger page. A task added mid-walk shows up once. Exact seed pages `[01,02] [03,04] [05,06] [08]`. Default page size 10. Filters. |
| Boundaries | Yes | Name 0, 1, 100 and 101 characters, with and without padding, and whitespace-only. `first` 0, 1, 50, 51, -1, 2.5 and 1,000,000. Final states (every event refused). Last page `hasNextPage=false`, and its `endCursor` leads to an empty page. 100 and 101 emoji (characters, not UTF-16 units). Empty `taskId` and a blank external ref `system`. |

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

Total: **2 h 15 min**, working with an AI assistant (Claude Code). This is
time spent directing, reviewing and correcting AI-assisted work, not typing
everything by hand.

| Activity | Time |
|---|---|
| Reading the contract, choosing language, framework and structure | 10 min |
| Stub | 10 min |
| Tests | 25 min |
| Runner and report (incl. repeat, stress and mutation runs) | 15 min |
| Findings, improvements and write-up | 25 min |
| Final review: re-reviewing against the requirements and verifying it matches the acceptance criteria; test naming, extra check-order test, test-writing skill, README | 50 min |
| **Total** | **2 h 15 min** |

## Use of AI Tools

I used Claude Code (Anthropic) as a pair programmer. I set the direction and
made the decisions; it wrote most of the code and drafts, ran them and
committed each step.

**What I did**
- Gave it the assignment and the submission guidelines, and required that it
  follow them: repo structure, README template, meaningful commits, clean code.
- Chose the language and framework: **TypeScript**, and moved the tests to
  **Playwright Test** (from the first Vitest version).
- Reviewed the output and questioned it until I understood the stub, the
  contract problems and every finding.
- Chose the **3 quality improvements**, out of a longer list it proposed.
- Asked for a full review of the work against the hiring brief, which found and
  closed gaps (see below).
- Set the test naming style: every test `When <situation>, then <result>`, and
  every `describe` a short area heading, so an interviewer can read the report.
- Asked for a test **beyond the assignment** in `check-order`, which became
  "only the winning error is returned".
- Asked for a short **`SKILL.md`** so the next person can add tests the same way.
- Ran the suite on my own machine (Node 22) and decided what went to `main`.

**What the AI did**
- Read the contract and proposed the spec layout and helpers.
- Wrote the stub, the tests, the runner, the mutation check and first drafts of
  these documents, then edited them to my instructions.
- Ran every check (typecheck, 3 repeat runs, stress run, mutation check).

**Mistakes the AI made, caught and fixed**
- **Malformed bodies were not malformed.** Playwright JSON-encoded string
  bodies, so the HTTP 400 tests got 200. Raw bodies are now sent as a `Buffer`.
- **`BASE_URL` clash** (Vitest version). Vite sets `BASE_URL=/`, so 180 of 187
  tests failed. The setting is now `API_BASE_URL`.
- **Filters pulled every test back in.** With `seed` depending on `contract`,
  `--grep-invert` ran the full suite. `seed` is now `contract`'s teardown.
- **Overstated flakiness evidence.** A summary claimed more than the runs
  showed; it was corrected, and `test:stress` was added as real evidence.
- **GraphQL failure envelope.** graphql-js returns `data: { task: null }`, not
  `data: null`. The stub forces `data: null`; the mismatch is finding F1.
- **Gaps found in my final review:** no CANCEL test for a user with no role on
  the task (3 tests added), missing request bodies in `FINDINGS.md`, and a wrong
  `@assumption` count.

## What I Would Do Next

- **More concurrency tests:** two simultaneous claims are covered; next would be
  parallel creates with the same external reference, where exactly one should
  succeed and the other get `CONFLICT` (FINDINGS Q19).
- **Combining characters in names:** emoji at the 100-character boundary are
  covered; graphemes such as `e` + accent need the counting rule settled (Q7).
- **Run against a real service in CI:** a GitHub Actions job running
  `npm ci && npm test` with `API_BASE_URL` pointing at staging, publishing
  `junit.xml` as a check, plus a nightly `test:stress` to track flakiness over
  time.
- **Schema contract test:** an introspection query compared against
  `stub/src/schema.graphql`, to catch schema drift between the real service and
  the stub.

# Findings

There is no real service, so every request in this file ran against the local
stub (`npm run stub`, `http://127.0.0.1:4000/graphql`). The stub implements the
contract and the whole suite passes against it, so I found **no defects in the
stub itself**. To show the suite would catch them in a real service, I planted
28 realistic defects in copies of the stub, one rule each
(`npm run test:mutation`). The suite caught all 28.

What follows are problems in the **contract**: places where two reasonable
implementations would behave differently, or where following the contract
leads to a product or reliability problem. Each one has steps that can be
replayed against any implementation.

All requests are `POST /graphql` with `Content-Type: application/json`.

---

## Suspected defects and contract problems

### F1. The failure envelope `data: null` contradicts the GraphQL spec for nullable fields

- **Steps to reproduce** (token `token-a-admin`):
  ```json
  { "query": "query ($id: ID!) { task(id: $id) { id } }", "variables": { "id": "task-07" } }
  ```
- **Expected** (contract, *Responses*): `{ "data": null, "errors": [{ "message": "...", "extensions": { "code": "NOT_FOUND" } }] }`
- **Actual:** graphql-js, the reference GraphQL implementation, returns
  `{ "data": { "task": null }, "errors": [...] }` by default, because `task` is a
  nullable field. That is what the GraphQL spec requires (error propagation
  stops at the first nullable parent). My stub only matches the contract
  because `stub/src/graphqlApi.ts` overwrites `data` with `null` whenever
  there are errors. A real service built on any standard GraphQL server will
  most likely return `data: { task: null }`.
- **Severity: Medium.** Clients written to the contract may check
  `data === null` to detect failure and would read a missing task as a
  success with an empty result. `expectError` in `tests/support/assertions.ts`
  asserts `data` is `null`, so all ~100 negative tests would fail against such a
  service. The mutation check confirms this (mutant "failure returns partial
  data").
- **Ask:** decide which behaviour is intended. Either make `task` non-null in
  the schema (so the spec yields `data: null`), or change the contract to say
  "check `errors`, not `data`".

### F2. Page order is undefined when two tasks share a `createdAt`

- **Steps to reproduce** (token `token-a-admin`): create two tasks in the same
  timestamp tick (for example a bulk import, or two concurrent requests), then
  walk the list with `first: 1`:
  ```json
  { "query": "query ($first: Int, $after: String) { tasks(first: $first, after: $after) { edges { cursor node { id createdAt } } pageInfo { hasNextPage endCursor } } }", "variables": { "first": 1 } }
  ```
- **Expected** (contract, *Pagination*): ordered by `createdAt` ascending, and
  walking the pages returns each task exactly once.
- **Actual:** the contract defines no tie-break. If a service orders by
  `createdAt` only and encodes only `createdAt` in the cursor, then
  `after` = "createdAt > cursor" skips the second of two tied tasks, and
  "createdAt >= cursor" repeats the first. The stub avoids this with a strictly
  increasing clock and a sequence number as tie-break, so this was **not
  observed**. It is a risk in the contract, not a reproduced failure.
- **Severity: High if it happens.** Tasks silently go missing from lists, and
  nothing in the response shows it. The "walking every page" tests (each task
  exactly once, count equals `totalCount`) would catch it, but only when ties
  actually occur during the run.
- **Ask:** specify a unique secondary sort key (for example `id`) and make
  cursors encode both.

### F3. A task can get stuck: nobody can move it on if its assignee leaves

- **Steps to reproduce:**
  1. Token `token-a-admin` creates a task with pool `["a-user1"]`:
     ```json
     { "query": "mutation ($input: CreateTaskInput!) { createTask(input: $input) { id state } }",
       "variables": { "input": { "name": "Stuck task", "category": "BUG", "assigneePool": ["a-user1"] } } }
     ```
  2. Token `token-a-user1` claims it (it becomes `InProgress`, assignee `a-user1`), using the `id` from step 1:
     ```json
     { "query": "mutation ($input: TransitionTaskInput!) { transitionTask(input: $input) { state assignee } }",
       "variables": { "input": { "taskId": "<id from step 1>", "event": "CLAIM" } } }
     ```
  3. Token `token-a-admin` sends the same mutation with `"event": "SUBMIT_FOR_REVIEW"` (or, later, `"COMPLETE"`).
- **Expected** (contract, *Workflow*): `FORBIDDEN`, because these events are
  for "the `assignee` only".
- **Actual:** `FORBIDDEN`, as the contract says. The problem is the contract:
  there is no event to unassign or reassign a task. If `a-user1` leaves, the
  only way out is `CANCEL`, and then the work is recorded as canceled rather
  than done.
- **Severity: Medium.** This is a product gap, not a crash, but it will show up
  as soon as people change teams.
- **Ask:** is an `UNCLAIM` or `REASSIGN` event (admin or assignee) planned?

### F4. HTTP 401 has no defined body or error code

- **Steps to reproduce:** send this body with **no** `Authorization` header (and again with `Authorization: Bearer token-nobody`):
  ```json
  { "query": "{ tasks(first: 1) { totalCount } }" }
  ```
- **Expected** (contract, *Responses*): HTTP 401. Nothing else is specified.
- **Actual:** HTTP 401 with whatever body the implementation chooses. The stub
  returns `{ "data": null, "errors": [{ "extensions": { "code": "UNAUTHENTICATED" } }] }`,
  but `UNAUTHENTICATED` is not one of the four contract codes.
- **Severity: Low.** Clients can branch on the status code. Still, every other
  failure has a machine-readable `code`, and this one does not.
- **Ask:** define the 401 (and 400) body. The suite asserts only the status
  code for these, so it will not break whatever is chosen.

### F5. The seed data cannot satisfy the `closedAt` rule as written

- **Steps to reproduce** (token `token-a-admin`) on a freshly seeded service, read `task-04` (Done), then `task-05` (Canceled):
  ```json
  { "query": "query ($id: ID!) { task(id: $id) { id state closedAt } }", "variables": { "id": "task-04" } }
  ```
- **Expected** (contract, *Workflow*): "Done and Canceled ... both set
  `closedAt`". So `closedAt` must be non-null for these two seed tasks.
- **Actual:** the seed JSON gives no `closedAt`, `createdAt` or `updatedAt`
  values, so an implementation that loads the seed literally would return
  `closedAt: null` for a Done task. The stub sets `closedAt = createdAt` for
  seeded final tasks.
- **Severity: Low** (test data only), but `expectTaskShape` will fail every read
  of `task-04` and `task-05` on a service that loads the seed literally.
- **Ask:** add timestamps to the seed, or confirm that seeded final tasks get a
  `closedAt`.

---

## Questions for the product owner

Each question lists the assumption I made so I could build and test. Tests
that pin down an assumption carry the Playwright tag `@assumption`. If the real
service differs, exactly those tests fail and every other test is unaffected.
To leave them out of a run: `npm test -- -- --grep-invert @assumption`.

| # | Question | Assumption in the stub | Pinned by |
|---|---|---|---|
| Q1 | Which wins when a request has **no valid token and a malformed body**: 401 or 400? | 401: authentication is checked before the body is parsed. | `transport` › `When the token is missing and the body is malformed, then HTTP 401` |
| Q2 | Is valid JSON that is **not a GraphQL request** (e.g. `{"hello":"world"}`, or an array) "malformed" (HTTP 400) or invalid input (HTTP 200 + `BAD_REQUEST`)? | 200 + `BAD_REQUEST`. Only bodies that do not parse as JSON get 400. | `transport` › `When the body is valid JSON but not a GraphQL request, then HTTP 200 with BAD_REQUEST` |
| Q3 | Are GraphQL **syntax and validation errors** (unknown field, missing argument, wrong variable type) `BAD_REQUEST`? | Yes, all of them. | `transport` › `When the query has a syntax error / asks for an unknown field ..., then HTTP 200 with BAD_REQUEST` |
| Q4 | May an **admin CLAIM** a task whose pool does not include them? The CLAIM rule names pool members only. | No: `FORBIDDEN`. Admin powers apply to `CANCEL` only. | `authorization` › `When an admin outside the pool claims a task with a pool, then FORBIDDEN` |
| Q5 | May an **admin SUBMIT or COMPLETE** for an assignee? (see F3) | No: `FORBIDDEN`. | `authorization` › `When an admin who created the task sends SUBMIT_FOR_REVIEW / COMPLETE, then FORBIDDEN` |
| Q6 | Is the **stored name trimmed**, or only trimmed for the length check? | Stored trimmed. | `create-task` › `When the name is ... plus surrounding spaces, then the stored name is trimmed` |
| Q7 | How is name **length counted**: UTF-16 units, code points, graphemes, or bytes? (An emoji is 2 UTF-16 units, 1 code point, 4 bytes.) | Unicode code points: 100 emoji (200 UTF-16 units) are accepted, 101 are not. Combining characters (graphemes) not tested. | `create-task` › `When the name is 100 emoji ..., then the task is created` and `When the name is 101 emoji, then BAD_REQUEST` |
| Q8 | May `assigneePool` hold **duplicates**, or the creator? May it be changed after creation? | Duplicates are kept as sent. The creator may be in the pool. There is no update operation. | none |
| Q9 | Is the **same external reference twice in one request** a `CONFLICT` or a `BAD_REQUEST`? | `CONFLICT`. | `create-task` › `When the same pair appears twice in one request, then CONFLICT` |
| Q10 | Does a **Canceled or Done task keep its external references** reserved? | Yes, the pair stays taken. | `create-task` › `When the pair belongs to a Canceled task, then CONFLICT` |
| Q11 | Are external references **case-sensitive and trimmed**? Are empty strings allowed? | Case-sensitive and not trimmed. Empty or blank `system`/`reference` is `BAD_REQUEST`. | `create-task` › `When an external ref has no reference, then BAD_REQUEST` and `When an external ref has a blank system, then BAD_REQUEST` |
| Q12 | Is `first` **outside 1-50** rejected, or clamped to the nearest limit? | Rejected with `BAD_REQUEST`. | `pagination` › `When first is zero / above the maximum ..., then BAD_REQUEST` |
| Q13 | What does an **invalid, empty or tampered cursor** return? And a cursor that came from another tenant's list? | Invalid or empty: `BAD_REQUEST`. Cursors encode a position only, so a foreign cursor works as a position and reveals nothing. | `pagination` › `When the cursor is random text / an empty string, then BAD_REQUEST` and `When tenant B pages with a cursor taken from tenant A's list, then only tenant B tasks come back` |
| Q14 | What fields does **`filter`** take? Does `totalCount` count the filtered set or all tasks? | `state`, `category`, `priority` (exact match, combined with AND). `totalCount` counts the filtered set. | `pagination` › `When filtering by ..., then every task matches` |
| Q15 | Is an **empty `taskId`** `BAD_REQUEST` or `NOT_FOUND`? | `BAD_REQUEST`. A missing or null `taskId` is `BAD_REQUEST` through the schema. | `check-order` › `When the taskId is an empty string, then BAD_REQUEST (not NOT_FOUND)`, plus null and missing |
| Q16 | Does **CANCEL clear the assignee**? | No, the assignee is kept, which records who was working on it. | `workflow` › `When ... cancels from ..., then Canceled with closedAt set` (checks the assignee is kept) |
| Q17 | Does a **rejected event** leave `updatedAt` unchanged? The contract only says successful changes update it. | Yes, a rejected request changes nothing. | `authorization`, `workflow` (task re-read and compared) |
| Q18 | What is the **timestamp format and precision**? | ISO-8601 UTC with milliseconds, e.g. `2026-01-01T00:00:00.000Z`. Tests accept any ISO-8601 with an offset. | `expectTaskShape` |
| Q19 | What happens when **two pool members CLAIM at the same moment**? | The first to arrive wins and the second gets `CONFLICT` (the stub serialises requests). | `workflow` › `When two pool members CLAIM at the same moment, then exactly one wins and the other gets CONFLICT` (both requests sent at once), and the sequential `When a second user claims an already claimed task, then CONFLICT` |
| Q20 | When a request **breaks several rules at once**, does `errors` hold only the winning error, or one per broken rule? The contract fixes which check wins, not what else is reported. | Only the winning error: exactly one entry. (Beyond the assignment: `expectError` only reads `errors[0]`, so without this test a service that also listed the losing checks would pass.) | `check-order` › `When a request breaks several rules at once, then errors holds exactly one error` |

## Places where the stub had to guess, and how the tests would expose a difference

- **Error envelope** (F1): if a real service returns `data: { op: null }`,
  `expectError` fails with "data must be null on failure" and prints the body.
- **Tie-break order** (F2): the stub never produces ties. Against a real
  service, run `npm run test:stress`, which creates tasks from 8 workers at once. The
  "each task exactly once" assertion names the duplicated ids.
- **Seed reset**: the stub has `POST /__admin/reset`, which is not part of the
  contract. Only the 7 tests in `seed-data.spec.ts` use it, and they skip
  (they do not fail) when it is missing. Every other test creates its own data
  and works on a service that has been used before.
- **`@assumption` tests**: 27 tests across the specs. Each carries the tag,
  which shows in every report next to the test name, so a failure says straight
  away that it is a contract question and not necessarily a bug.

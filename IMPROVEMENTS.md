# Suggested quality improvements for the service team

Three suggestions, each from a problem I actually hit while writing the suite.
Each has a short "in plain words" summary, then the detail.

## 1. Make the service testable without shared state

**In plain words:** today every test shares one whiteboard (the seed data).
If one test writes on it, the next test reads the wrong thing. Give each test
run its own clean whiteboard.

**Suggestion:** offer a test-only way to get a known starting point: either a
seed/reset endpoint enabled only in test environments (like the stub's
`POST /__admin/reset`), or, better, an endpoint that creates a throw-away
tenant with its own users and tokens for each test run.

**Why:** today the only fixed data is the shared seed. Any test that changes
it (claims `task-01`, cancels `task-06`) breaks every other test and the next
run. So this suite never touches seed tasks and checks seed numbers only behind
a reset it may not have. Per-run tenants would let even the exact-count tests run in parallel
against a shared staging environment, and clean up by dropping the tenant.

## 2. Publish the schema and an error catalogue, and close the gaps in the contract

**In plain words:** the rulebook has blank spots, and I had to guess in 14
places. Write the missing rules down, so the service, its users and the tests
all follow the same ones.

**Suggestion:** publish the GraphQL SDL (including the `TaskFilter` fields) and
a short error catalogue listing every code, when it is returned, and the
body for HTTP 400 and 401. Settle the questions in `FINDINGS.md`, starting
with:
- `data: null` versus the GraphQL spec's `data: { field: null }` (F1)
- a unique tie-break for pagination order and cursors (F2)
- clamp or reject `first` out of range; invalid-cursor behaviour

**Why:** 14 of the suite's 186 tests pin down behaviour the contract does
not define. Each is a place where the service and its clients can disagree
without anyone noticing. A published SDL also lets clients and this suite
validate queries statically and run schema-diff checks in CI, so a breaking
change (a renamed field, a removed enum value) is caught before release.

## 3. Make failures traceable and changes auditable

**In plain words: keep receipts.** This whole service is about *who* is
allowed to do *what*, yet it keeps no record of who actually did what. Today:

- **A task is canceled, and nobody can say by whom.** The task only shows its
  final state, `assignee` and `updatedAt`.
- **Two people press "claim" at the same moment.** One wins, the other gets an
  error, and nothing shows why.
- **A customer reports "I got an error at 10:42".** Nothing links that error to
  the server's logs, so support has to guess which request it was.

**Suggestion:**

1. **A request id on every response.** Put it in `errors[].extensions` and in a
   response header, and log it on the server:
   ```json
   { "data": null,
     "errors": [{ "message": "...",
                  "extensions": { "code": "FORBIDDEN", "requestId": "req-7f3a9c" } }] }
   ```
   A failing test or a bug report then carries the exact id to search for in
   the logs.

2. **A history on every task** (an audit trail): who did which event, from
   which state, and when. It could be exposed as `Task.history`:
   ```json
   "history": [
     { "event": "CREATE",            "by": "a-admin", "to": "Open",       "at": "2026-12-01T09:00:00.000Z" },
     { "event": "CLAIM",             "by": "a-user1", "from": "Open",       "to": "InProgress", "at": "2026-12-01T09:05:12.301Z" },
     { "event": "SUBMIT_FOR_REVIEW", "by": "a-user1", "from": "InProgress", "to": "InReview",   "at": "2026-12-01T11:40:03.118Z" },
     { "event": "CANCEL",            "by": "a-admin", "from": "InReview",   "to": "Canceled",   "at": "2026-12-01T12:02:47.950Z" }
   ]
   ```
   Now "who canceled this?" has an answer: `a-admin`, at 12:02.

3. **A `version` number on every task,** sent back on `transitionTask`. A
   change made from an old version is refused with `CONFLICT`. So when two
   people act at once, the second one always gets a clear "someone changed
   this first, reload", instead of depending on timing.

**Why:**

- **It turns permission bugs from invisible into visible.** If the service ever
  let the wrong person cancel a task (one of the rules this suite tests), the
  history would show it in production. Today it would leave no trace.
- **It speeds up debugging.** A request id joins the client's error, the test
  report and the server log in seconds.
- **It makes races predictable.** FINDINGS Q19 (two simultaneous claims)
  becomes a defined, testable outcome instead of "whoever arrived first".
- **It makes the service easier to test.** Tests could assert the history
  itself, e.g. "after CANCEL by a-admin, the last history entry says
  `by: a-admin`", which checks *who* acted, not just the end result.

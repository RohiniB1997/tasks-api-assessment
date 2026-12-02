# Suggested quality improvements for the service team

The first three are my main suggestions, each from a problem I actually hit
while writing the suite. Four smaller ideas follow under "More ideas". Each
has a short "in plain words" summary, then the detail.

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

---

# More ideas

## 4. Say *which* field is wrong, not just "BAD_REQUEST"

**In plain words:** today a form error says "something is wrong" but not
*what*. Tell the user which box to fix.

**Today:** creating a task with a 101-character name and a made-up pool member
returns only:
```json
{ "errors": [{ "message": "...", "extensions": { "code": "BAD_REQUEST" } }] }
```
The message text is free-form and may change, so clients (and this suite)
cannot rely on it. A client can't tell whether the name, the category or the
pool was the problem.

**Suggestion:** add machine-readable details next to the code:
```json
{ "extensions": { "code": "BAD_REQUEST",
                  "field": "input.name",
                  "reason": "TOO_LONG",
                  "limit": 100 } }
```
and return one error per broken field, so a client can show every problem at
once.

**Why:** the UI can highlight the right input. Tests can check *why* a request
was refused, so a name-length bug can't hide behind a pool error that happens
to return the same code. Support needs no guesswork.

## 5. Let a stuck task be handed over (UNCLAIM / REASSIGN)

**In plain words:** if the person working on a task goes on holiday or leaves,
nobody else can finish it. Add a way to give the task back or hand it on.

**Today** (FINDINGS F3): only the assignee may `SUBMIT_FOR_REVIEW` or
`COMPLETE`. Not even an admin can step in. The only way out is `CANCEL`, which
records finished work as canceled and skews every report.

**Suggestion:** two new events:

| Event | From | To | Who |
|---|---|---|---|
| `UNCLAIM` | `InProgress` | `Open` (assignee cleared) | the assignee or an admin |
| `REASSIGN` (with `assigneeId`) | `InProgress`, `InReview` | same state, new assignee | an admin; the new assignee must be in the pool |

**Why:** real teams change. Without this, admins will ask for database fixes,
which bypass every rule this suite checks. Both events fit the existing
workflow table and are easy to test the same way (right user, wrong user,
wrong state, other tenant).

## 6. Make "create" safe to retry (idempotency key)

**In plain words:** if the internet drops just after you press "create", you
don't know whether it worked. Pressing again should not make a second copy.

**Today:** a client that retries `createTask` after a timeout creates a
duplicate task. The external-reference rule only catches this when the task
has a reference. Without one, you silently get two identical tasks.

**Suggestion:** accept an optional `Idempotency-Key` header (or a
`clientMutationId` input field). The same key within, say, 24 hours returns the
task created the first time instead of creating a new one:
```
POST /graphql   Idempotency-Key: 6c1e-...   -> creates task-42
POST /graphql   Idempotency-Key: 6c1e-...   -> returns task-42 again, nothing new
```

**Why:** mobile clients, flaky networks and automatic retries in HTTP
libraries make duplicate creates common in production. It is also simple to
test: send the same request twice and assert one task and the same id.

## 7. Offer a health check endpoint

**In plain words:** give tools a simple "are you awake?" button, so they don't
have to wait a fixed time and hope.

**Today:** the contract has only `POST /graphql`, and the stub had to add
`GET /health` so the test runner could poll for readiness instead of
sleeping. A real service without one forces CI pipelines and load balancers to
guess, usually with fixed sleeps, which make runs slow and flaky.

**Suggestion:** a `GET /health` that needs no token and answers quickly:
```json
{ "status": "ok", "version": "1.4.2", "database": "ok" }
```
Optionally, split it into "alive" (the process is running) and "ready" (it can
serve requests, e.g. the database is reachable).

**Why:** CI can wait exactly as long as needed. Deployments can hold traffic
until the service is ready, and monitoring can alert when it isn't. The
`version` field also tells a test report exactly which build was tested.


# Suggested quality improvements for the service team

## 1. Make the service testable without shared state

**Suggestion:** offer a test-only way to get a known starting point: either a
seed/reset endpoint enabled only in test environments (like the stub's
`POST /__admin/reset`), or, better, an endpoint that creates a throw-away
tenant with its own users and tokens for each test run.

**Why:** today the only fixed data is the shared seed. Any test that changes
it (claims `task-01`, cancels `task-06`) breaks every other test and the next
run. So this suite never touches seed tasks and checks seed numbers only behind
a reset it may not have. Per-run tenants would let tests run in parallel against
a shared staging environment, assert exact counts, and clean up by dropping the
tenant.

## 2. Publish the schema and an error catalogue, and close the gaps in the contract

**Suggestion:** publish the GraphQL SDL (including the `TaskFilter` fields) and
a short error catalogue listing every code, when it is returned, and the
body for HTTP 400 and 401. Settle the questions in `FINDINGS.md`, starting
with:
- `data: null` versus the GraphQL spec's `data: { field: null }` (F1)
- a unique tie-break for pagination order and cursors (F2)
- clamp or reject `first` out of range; invalid-cursor behaviour

**Why:** around 16 of the suite's 187 tests pin down behaviour the contract does
not define. Each is a place where the service and its clients can disagree
without anyone noticing. A published SDL also lets clients and this suite
validate queries statically and run schema-diff checks in CI, so a breaking
change (a renamed field, a removed enum value) is caught before release.

## 3. Make failures traceable and changes auditable

**Suggestion:**
- Put a request id in `errors[].extensions` (and a response header) and log it
  on the server, so a failing test or a client bug report can be matched to
  server logs.
- Record every transition (who, which event, from which state, when) and
  expose it, for example as `Task.history`.
- Add a `version` field and optional optimistic locking on `transitionTask`.

**Why:** the workflow rules are about *who* did *what*. Today the only trace is
`assignee` and `updatedAt`. A canceled task does not say who canceled it, and two
pool members claiming at the same moment (FINDINGS Q19) can only be resolved
by server-side timing. A history makes authorization bugs visible in
production. A version field gives clients a deterministic `CONFLICT` instead of
a race.

---
name: write-api-test
description: Write or change a Playwright test for the Tasks GraphQL API in this repo. Use when asked to add, extend or fix a test in tests/*.spec.ts.
---

# Write an API test

## 1. Pick the file

| Rule area | File |
|---|---|
| HTTP status, tokens, bad bodies | `tests/transport.spec.ts` |
| `task(id)` | `tests/task-query.spec.ts` |
| `createTask` | `tests/create-task.spec.ts` |
| State machine | `tests/workflow.spec.ts` |
| Who may do which event | `tests/authorization.spec.ts` |
| Which error wins | `tests/check-order.spec.ts` |
| Tenant A vs tenant B | `tests/tenant-isolation.spec.ts` |
| `tasks` paging and filters | `tests/pagination.spec.ts` |
| Exact seed numbers (needs reset) | `tests/seed-data.spec.ts` |

## 2. Name it

`When <situation>, then <result>`, inside a `test.describe('<Area>: <rule>')`.

```
Tenant isolation: changing another tenant's tasks
  › When another tenant's admin sends CANCEL, then NOT_FOUND and the task is unchanged
```

## 3. Write it

```ts
import { expectError } from './support/assertions';
import { A_ADMIN, B_ADMIN, NOT_FOUND } from './support/contract';
import { expect, test } from './support/fixtures';

test("When another tenant's admin sends CANCEL, then NOT_FOUND and the task is unchanged", async ({ api, tasks }) => {
  const task = await tasks.inState('Open', { creator: A_ADMIN });                  // 1. own data
  expectError(await api.transitionTask(B_ADMIN, task.id, 'CANCEL'), NOT_FOUND);    // 2. act + check code
  expect(await tasks.read(A_ADMIN, task.id)).toEqual(task);                         // 3. nothing changed
});
```

**Tools**

- `tasks`: `create(user, input?)`, `inState(state, { creator, pool, worker })`, `move(task, user, event)`, `read(user, id)`, `listAll(user)`
- `api`: `getTask`, `listTasks`, `createTask` and `transitionTask` return the raw response. `postRaw(body, headers)` is for 400/401 tests.
- **Asserts:** `expectData(resp, 'op')`, `expectError(resp, CODE)`, `expectHttpStatus(resp, 400 | 401)`, `expectTaskShape(task)`
- **Contract values** (users, codes, limits, seed): `tests/support/contract.ts`

## 4. Rules

1. **Create your own tasks.** Never change a seed task. Use `uniqueName()` for names and refs.
2. **Take expected values from `contract.ts`,** never from a response.
3. **On a refused request, re-read the task** and expect it to be unchanged.
4. **No sleeps,** no shared state, and no `totalCount` arithmetic: other tests run at the same time.
5. **Many inputs, one rule:** loop `test(...)` over a small case table.
6. **Rule not written in the contract:** add the `ASSUMPTION` tag (`test(name, ASSUMPTION, fn)`) and a row in FINDINGS.md *Questions for the product owner*.

## 5. Check it

```bash
npm run typecheck
npx playwright test tests/<file>.spec.ts
npm test
npm run test:mutation
```

The last command checks the suite still catches every planted defect. For a new rule, add a mutant to `scripts/mutation-check.ts` and confirm your test catches it.

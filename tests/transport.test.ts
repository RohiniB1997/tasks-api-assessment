/**
 * Transport rules: HTTP 401 for a missing or unknown token, HTTP 400 for a
 * malformed JSON body, and HTTP 200 for everything else, including GraphQL
 * documents that are themselves invalid.
 */

import { describe, expect, it } from 'vitest';
import { expectError, expectHttpStatus } from './support/assertions';
import { as, bearer, postRaw } from './support/client';
import { A_ADMIN, ALL_USERS, BAD_REQUEST } from './support/contract';
import { TASK_QUERY } from './support/operations';

const validBody = JSON.stringify({ query: TASK_QUERY, variables: { id: 'task-01' } });

describe('HTTP 401: missing or unknown token', () => {
  it.each([
    { case: 'no Authorization header', headers: {} },
    { case: 'unknown token', headers: bearer('token-nobody') },
    { case: 'empty bearer token', headers: { Authorization: 'Bearer ' } },
    { case: 'token without the Bearer scheme', headers: { Authorization: 'token-a-admin' } },
    { case: 'wrong scheme', headers: { Authorization: 'Basic token-a-admin' } },
    { case: 'token of a known user with different case', headers: bearer('TOKEN-A-ADMIN') },
  ])('$case -> 401', async ({ headers }) => {
    expectHttpStatus(await postRaw(validBody, headers), 401);
  });

  it('[assumption] 401 wins over a malformed body: auth is checked before parsing', async () => {
    expectHttpStatus(await postRaw('{not json', {}), 401);
  });
});

describe('HTTP 400: malformed JSON body', () => {
  it.each([
    { case: 'truncated object', body: '{"query": "{ task(id: \\"task-01\\") { id } }"' },
    { case: 'not JSON at all', body: 'query { tasks { totalCount } }' },
    { case: 'empty body', body: '' },
    { case: 'trailing comma', body: '{"query": "{ tasks { totalCount } }",}' },
  ])('$case -> 400', async ({ body }) => {
    expectHttpStatus(await postRaw(body, bearer(A_ADMIN.token)), 400);
  });
});

describe('HTTP 200 for everything else', () => {
  it.each(ALL_USERS.map((user) => ({ user: user.id, token: user.token })))(
    'every listed token is accepted: $user',
    async ({ token }) => {
      const response = await postRaw(JSON.stringify({ query: '{ tasks(first: 1) { totalCount } }' }), bearer(token));
      expect(response.status).toBe(200);
    },
  );

  it.each([
    { case: 'GraphQL syntax error', query: '{ tasks( }' },
    { case: 'unknown field', query: '{ tasks { totalCount colour } }' },
    { case: 'unknown operation', query: '{ deleteEverything }' },
    { case: 'missing required argument', query: '{ task { id } }' },
  ])('invalid GraphQL document ($case) -> 200 with BAD_REQUEST', async ({ query }) => {
    expectError(await as(A_ADMIN).execute(query), BAD_REQUEST);
  });

  it('wrong variable type -> 200 with BAD_REQUEST', async () => {
    expectError(await as(A_ADMIN).execute('query ($n: Int) { tasks(first: $n) { totalCount } }', { n: 'ten' }), BAD_REQUEST);
  });

  it('[assumption] valid JSON that is not a GraphQL request -> 200 with BAD_REQUEST', async () => {
    expectError(await postRaw(JSON.stringify({ hello: 'world' }), bearer(A_ADMIN.token)), BAD_REQUEST);
  });
});

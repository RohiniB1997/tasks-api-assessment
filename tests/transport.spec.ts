/**
 * Transport rules: HTTP 401 for a missing or unknown token, HTTP 400 for a
 * malformed JSON body, and HTTP 200 for everything else, including GraphQL
 * documents that are themselves invalid.
 */

import { bearer } from './support/api';
import { expectError, expectHttpStatus } from './support/assertions';
import { A_ADMIN, ALL_USERS, BAD_REQUEST } from './support/contract';
import { ASSUMPTION, expect, test } from './support/fixtures';
import { TASK_QUERY } from './support/operations';

const validBody = JSON.stringify({ query: TASK_QUERY, variables: { id: 'task-01' } });

test.describe('HTTP 401: missing or unknown token', () => {
  const cases: { name: string; headers: Record<string, string> }[] = [
    { name: 'no Authorization header', headers: {} },
    { name: 'unknown token', headers: bearer('token-nobody') },
    { name: 'empty bearer token', headers: { Authorization: 'Bearer ' } },
    { name: 'token without the Bearer scheme', headers: { Authorization: 'token-a-admin' } },
    { name: 'wrong scheme', headers: { Authorization: 'Basic token-a-admin' } },
    { name: 'known token in different case', headers: bearer('TOKEN-A-ADMIN') },
  ];
  for (const { name, headers } of cases) {
    test(`${name} -> 401`, async ({ api }) => {
      expectHttpStatus(await api.postRaw(validBody, headers), 401);
    });
  }

  test('401 wins over a malformed body: auth is checked before parsing', ASSUMPTION, async ({ api }) => {
    expectHttpStatus(await api.postRaw('{not json', {}), 401);
  });
});

test.describe('HTTP 400: malformed JSON body', () => {
  const bodies = [
    { name: 'truncated object', body: '{"query": "{ task(id: \\"task-01\\") { id } }"' },
    { name: 'not JSON at all', body: 'query { tasks { totalCount } }' },
    { name: 'empty body', body: '' },
    { name: 'trailing comma', body: '{"query": "{ tasks { totalCount } }",}' },
  ];
  for (const { name, body } of bodies) {
    test(`${name} -> 400`, async ({ api }) => {
      expectHttpStatus(await api.postRaw(body, bearer(A_ADMIN.token)), 400);
    });
  }
});

test.describe('HTTP 200 for everything else', () => {
  for (const user of ALL_USERS) {
    test(`listed token is accepted: ${user.id}`, async ({ api }) => {
      const response = await api.execute(user, '{ tasks(first: 1) { totalCount } }');
      expect(response.status).toBe(200);
    });
  }

  const invalidDocuments = [
    { name: 'GraphQL syntax error', query: '{ tasks( }' },
    { name: 'unknown field', query: '{ tasks { totalCount colour } }' },
    { name: 'unknown operation', query: '{ deleteEverything }' },
    { name: 'missing required argument', query: '{ task { id } }' },
  ];
  for (const { name, query } of invalidDocuments) {
    test(`invalid GraphQL document (${name}) -> 200 with BAD_REQUEST`, async ({ api }) => {
      expectError(await api.execute(A_ADMIN, query), BAD_REQUEST);
    });
  }

  test('wrong variable type -> 200 with BAD_REQUEST', async ({ api }) => {
    expectError(await api.execute(A_ADMIN, 'query ($n: Int) { tasks(first: $n) { totalCount } }', { n: 'ten' }), BAD_REQUEST);
  });

  test('valid JSON that is not a GraphQL request -> 200 with BAD_REQUEST', ASSUMPTION, async ({ api }) => {
    expectError(await api.postRaw(JSON.stringify({ hello: 'world' }), bearer(A_ADMIN.token)), BAD_REQUEST);
  });
});

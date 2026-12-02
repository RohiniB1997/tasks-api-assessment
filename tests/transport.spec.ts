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

test.describe('Auth: a missing or unknown token returns HTTP 401', () => {
  const cases: { name: string; headers: Record<string, string> }[] = [
    { name: 'there is no Authorization header', headers: {} },
    { name: 'the token is unknown', headers: bearer('token-nobody') },
    { name: 'the bearer token is empty', headers: { Authorization: 'Bearer ' } },
    { name: 'the token has no Bearer prefix', headers: { Authorization: 'token-a-admin' } },
    { name: 'the scheme is Basic instead of Bearer', headers: { Authorization: 'Basic token-a-admin' } },
    { name: 'a known token is sent in upper case', headers: bearer('TOKEN-A-ADMIN') },
  ];
  for (const { name, headers } of cases) {
    test(`When ${name}, then HTTP 401`, async ({ api }) => {
      expectHttpStatus(await api.postRaw(validBody, headers), 401);
    });
  }

  test('When the token is missing and the body is malformed, then HTTP 401 (auth is checked first)', ASSUMPTION, async ({ api }) => {
    expectHttpStatus(await api.postRaw('{not json', {}), 401);
  });
});

test.describe('Body: malformed JSON returns HTTP 400', () => {
  const bodies = [
    { name: 'the JSON is cut off', body: '{"query": "{ task(id: \\"task-01\\") { id } }"' },
    { name: 'the body is not JSON', body: 'query { tasks { totalCount } }' },
    { name: 'the body is empty', body: '' },
    { name: 'the JSON has a trailing comma', body: '{"query": "{ tasks { totalCount } }",}' },
  ];
  for (const { name, body } of bodies) {
    test(`When ${name}, then HTTP 400`, async ({ api }) => {
      expectHttpStatus(await api.postRaw(body, bearer(A_ADMIN.token)), 400);
    });
  }
});

test.describe('Valid JSON: always HTTP 200, with errors in the body', () => {
  for (const user of ALL_USERS) {
    test(`When the token of ${user.id} is sent, then HTTP 200`, async ({ api }) => {
      const response = await api.execute(user, '{ tasks(first: 1) { totalCount } }');
      expect(response.status).toBe(200);
    });
  }

  const invalidDocuments = [
    { name: 'the query has a syntax error', query: '{ tasks( }' },
    { name: 'the query asks for an unknown field', query: '{ tasks { totalCount colour } }' },
    { name: 'the query calls an unknown operation', query: '{ deleteEverything }' },
    { name: 'a required argument is missing', query: '{ task { id } }' },
  ];
  for (const { name, query } of invalidDocuments) {
    test(`When ${name}, then HTTP 200 with BAD_REQUEST`, async ({ api }) => {
      expectError(await api.execute(A_ADMIN, query), BAD_REQUEST);
    });
  }

  test('When a variable has the wrong type, then HTTP 200 with BAD_REQUEST', async ({ api }) => {
    expectError(await api.execute(A_ADMIN, 'query ($n: Int) { tasks(first: $n) { totalCount } }', { n: 'ten' }), BAD_REQUEST);
  });

  test('When the body is valid JSON but not a GraphQL request, then HTTP 200 with BAD_REQUEST', ASSUMPTION, async ({ api }) => {
    expectError(await api.postRaw(JSON.stringify({ hello: 'world' }), bearer(A_ADMIN.token)), BAD_REQUEST);
  });
});

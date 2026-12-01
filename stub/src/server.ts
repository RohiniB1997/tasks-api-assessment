/**
 * HTTP transport of the stub.
 *
 *   POST /graphql         the API under test (the only contract endpoint)
 *   GET  /health          readiness probe, so the runner polls instead of sleeping
 *   POST /__admin/reset   test-support hook: restore the seed data
 *
 * The two extra routes are not part of the contract. The suite needs the reset
 * hook only for the few tests that assert exact seed counts, and skips those
 * when the target service does not offer it.
 */

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { TaskStore, userForToken } from './domain';
import { executeRequest } from './graphqlApi';

const store = new TaskStore();

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const encoded = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(encoded) });
  res.end(encoded);
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function bearerToken(req: IncomingMessage): string | undefined {
  const match = /^Bearer\s+(\S+)\s*$/.exec(req.headers.authorization ?? '');
  return match?.[1];
}

function errorBody(code: string, message: string) {
  return { data: null, errors: [{ message, extensions: { code } }] };
}

async function handleGraphql(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const rawBody = await readBody(req);

  // Authentication is checked before the body is parsed (an assumption, see
  // FINDINGS.md): an unauthenticated caller learns nothing else.
  const user = userForToken(bearerToken(req));
  if (!user) {
    sendJson(res, 401, errorBody('UNAUTHENTICATED', 'Missing or unknown token'));
    return;
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    sendJson(res, 400, errorBody('BAD_REQUEST', 'Malformed JSON body'));
    return;
  }

  sendJson(res, 200, executeRequest(store, user, payload));
}

async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
  switch (`${req.method} ${req.url}`) {
    case 'POST /graphql':
      return handleGraphql(req, res);
    case 'GET /health':
      return sendJson(res, 200, { status: 'ok' });
    case 'POST /__admin/reset':
      store.reset();
      return sendJson(res, 200, { status: 'reset' });
    default:
      return sendJson(res, 404, { error: 'not found' });
  }
}

const server = createServer((req, res) => {
  route(req, res).catch((error: unknown) => {
    console.error(error);
    sendJson(res, 500, errorBody('INTERNAL', 'Unexpected stub error'));
  });
});

const port = Number(process.env.PORT ?? 4000);
const host = process.env.HOST ?? '127.0.0.1';

server.listen(port, host, () => {
  const { port: boundPort } = server.address() as AddressInfo;
  console.log(`Tasks API stub listening on http://${host}:${boundPort}/graphql`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => server.close(() => process.exit(0)));
}

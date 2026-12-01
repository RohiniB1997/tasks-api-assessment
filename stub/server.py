"""HTTP transport of the stub.

Routes:
  POST /graphql         the API under test (the only contract endpoint)
  GET  /health          readiness probe used by the runner instead of sleeps
  POST /__admin/reset   test-support hook: restore the seed data

The two extra routes are not part of the contract. The suite only needs
/__admin/reset for the few tests that assert exact seed counts, and skips
them when the target service has no such hook.
"""

from __future__ import annotations

import argparse
import json
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

from .domain import TaskStore, user_for_token
from .graphql_api import execute

STORE = TaskStore()


class TasksApiHandler(BaseHTTPRequestHandler):
    server_version = "TasksApiStub/1.0"

    # ---- routing ----------------------------------------------------------

    def do_GET(self) -> None:  # noqa: N802 (http.server naming)
        if self.path == "/health":
            self._send_json(HTTPStatus.OK, {"status": "ok"})
        else:
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "not found"})

    def do_POST(self) -> None:  # noqa: N802
        if self.path == "/graphql":
            self._handle_graphql()
        elif self.path == "/__admin/reset":
            STORE.reset()
            self._send_json(HTTPStatus.OK, {"status": "reset"})
        else:
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "not found"})

    # ---- /graphql ---------------------------------------------------------

    def _handle_graphql(self) -> None:
        body = self._read_body()  # always drain the body, even on 401

        # Authentication is checked before the body is parsed (assumption,
        # see FINDINGS.md): an unauthenticated caller learns nothing else.
        user = user_for_token(self._bearer_token())
        if user is None:
            self._send_json(
                HTTPStatus.UNAUTHORIZED,
                {"data": None, "errors": [{"message": "Missing or unknown token", "extensions": {"code": "UNAUTHENTICATED"}}]},
            )
            return

        try:
            payload = json.loads(body)
        except (json.JSONDecodeError, UnicodeDecodeError):
            self._send_json(
                HTTPStatus.BAD_REQUEST,
                {"data": None, "errors": [{"message": "Malformed JSON body", "extensions": {"code": "BAD_REQUEST"}}]},
            )
            return

        self._send_json(HTTPStatus.OK, execute(STORE, user, payload))

    # ---- helpers ----------------------------------------------------------

    def _bearer_token(self) -> str | None:
        header = self.headers.get("Authorization", "")
        scheme, _, token = header.partition(" ")
        return token.strip() if scheme == "Bearer" and token.strip() else None

    def _read_body(self) -> bytes:
        length = int(self.headers.get("Content-Length") or 0)
        return self.rfile.read(length) if length > 0 else b""

    def _send_json(self, status: HTTPStatus, body: Any) -> None:
        encoded = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(encoded)))
        self.end_headers()
        self.wfile.write(encoded)

    def log_message(self, format: str, *args: Any) -> None:  # keep test output quiet
        pass


def main() -> None:
    parser = argparse.ArgumentParser(description="Run the Tasks GraphQL API stub.")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=4000)
    args = parser.parse_args()

    server = ThreadingHTTPServer((args.host, args.port), TasksApiHandler)
    print(f"Tasks API stub listening on http://{args.host}:{server.server_port}/graphql", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()

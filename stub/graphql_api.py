"""GraphQL layer of the stub: schema loading, resolvers and response shaping."""

from __future__ import annotations

from datetime import datetime
from pathlib import Path
from typing import Any

from graphql import GraphQLError, build_schema, graphql_sync

from .domain import BAD_REQUEST, ApiError, Task, TaskStore, User

SCHEMA = build_schema((Path(__file__).parent / "schema.graphql").read_text())


def _iso(moment: datetime | None) -> str | None:
    if moment is None:
        return None
    return moment.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def task_to_graphql(task: Task) -> dict[str, Any]:
    return {
        "id": task.id,
        "tenantId": task.tenant_id,
        "name": task.name,
        "category": task.category,
        "priority": task.priority,
        "state": task.state,
        "createdBy": task.created_by,
        "assignee": task.assignee,
        "assigneePool": list(task.assignee_pool),
        "externalRefs": [dict(ref) for ref in task.external_refs],
        "createdAt": _iso(task.created_at),
        "updatedAt": _iso(task.updated_at),
        "closedAt": _iso(task.closed_at),
    }


class _Resolvers:
    """Root value whose attributes graphql-core calls as field resolvers."""

    def __init__(self, store: TaskStore):
        self._store = store

    def task(self, info, id: str):
        return task_to_graphql(self._store.get(info.context, id))

    def tasks(self, info, filter: dict | None = None, first: int | None = 10, after: str | None = None):
        connection = self._store.list(info.context, filter, first, after)
        for edge in connection["edges"]:
            edge["node"] = task_to_graphql(edge["node"])
        return connection

    def createTask(self, info, input: dict):
        return task_to_graphql(self._store.create(info.context, input))

    def transitionTask(self, info, input: dict):
        return task_to_graphql(self._store.transition(info.context, input["taskId"], input["event"]))


def _error_entry(error: GraphQLError) -> dict[str, Any]:
    original = error.original_error
    if isinstance(original, ApiError):
        return {"message": original.message, "extensions": {"code": original.code}}
    # Syntax errors, unknown fields, invalid enum values, wrong variable
    # types: everything GraphQL itself rejects is invalid input.
    return {"message": error.message, "extensions": {"code": BAD_REQUEST}}


def execute(store: TaskStore, user: User, payload: Any) -> dict[str, Any]:
    """Run one GraphQL request and shape the body the way the contract demands."""
    if not isinstance(payload, dict) or not isinstance(payload.get("query"), str):
        return _failure("Body must be a JSON object with a string 'query'")
    variables = payload.get("variables")
    if variables is not None and not isinstance(variables, dict):
        return _failure("'variables' must be a JSON object")

    result = graphql_sync(
        SCHEMA,
        payload["query"],
        root_value=_Resolvers(store),
        context_value=user,
        variable_values=variables,
        operation_name=payload.get("operationName"),
    )
    if result.errors:
        # Contract: a failure is { data: null, errors: [...] }, never partial data.
        return {"data": None, "errors": [_error_entry(e) for e in result.errors]}
    return {"data": result.data}


def _failure(message: str) -> dict[str, Any]:
    return {"data": None, "errors": [{"message": message, "extensions": {"code": BAD_REQUEST}}]}

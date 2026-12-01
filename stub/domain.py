"""Domain model and business rules of the Tasks API stub.

This module knows nothing about HTTP or GraphQL. It holds the users, the
task store, the workflow table and the validation rules taken from the
assignment contract, and it signals rule violations with ``ApiError`` carrying
one of the contract's error codes.
"""

from __future__ import annotations

import base64
import binascii
import copy
import threading
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone

# --------------------------------------------------------------------------
# Errors
# --------------------------------------------------------------------------

BAD_REQUEST = "BAD_REQUEST"
NOT_FOUND = "NOT_FOUND"
FORBIDDEN = "FORBIDDEN"
CONFLICT = "CONFLICT"


class ApiError(Exception):
    """A rule violation that the API reports in the GraphQL ``errors`` array."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


# --------------------------------------------------------------------------
# Users
# --------------------------------------------------------------------------


@dataclass(frozen=True)
class User:
    id: str
    tenant_id: str
    role: str

    @property
    def is_admin(self) -> bool:
        return self.role == "admin"


USERS_BY_TOKEN: dict[str, User] = {
    "token-a-admin": User("a-admin", "A", "admin"),
    "token-a-user1": User("a-user1", "A", "user"),
    "token-a-user2": User("a-user2", "A", "user"),
    "token-a-user3": User("a-user3", "A", "user"),
    "token-b-admin": User("b-admin", "B", "admin"),
}

USERS_BY_ID: dict[str, User] = {user.id: user for user in USERS_BY_TOKEN.values()}


def user_for_token(token: str | None) -> User | None:
    return USERS_BY_TOKEN.get(token) if token else None


# --------------------------------------------------------------------------
# Workflow
# --------------------------------------------------------------------------

OPEN, IN_PROGRESS, IN_REVIEW, DONE, CANCELED = (
    "Open",
    "InProgress",
    "InReview",
    "Done",
    "Canceled",
)
FINAL_STATES = frozenset({DONE, CANCELED})

# event -> (states it may start from, state it leads to)
TRANSITIONS: dict[str, tuple[frozenset[str], str]] = {
    "CLAIM": (frozenset({OPEN}), IN_PROGRESS),
    "SUBMIT_FOR_REVIEW": (frozenset({IN_PROGRESS}), IN_REVIEW),
    "COMPLETE": (frozenset({IN_REVIEW}), DONE),
    "CANCEL": (frozenset({OPEN, IN_PROGRESS, IN_REVIEW}), CANCELED),
}

CATEGORIES = frozenset({"BUG", "REQUEST"})
PRIORITIES = frozenset({"LOW", "MEDIUM", "HIGH"})
NAME_MAX_LENGTH = 100
PAGE_SIZE_MIN, PAGE_SIZE_MAX = 1, 50


@dataclass
class Task:
    id: str
    tenant_id: str
    name: str
    category: str
    priority: str
    state: str
    created_by: str
    assignee: str | None
    assignee_pool: list[str]
    external_refs: list[dict[str, str]]
    created_at: datetime
    updated_at: datetime
    closed_at: datetime | None = None
    sequence: int = field(default=0)  # insertion order, used for cursors


def _may_perform(user: User, task: Task, event: str) -> bool:
    if event == "CLAIM":
        return not task.assignee_pool or user.id in task.assignee_pool
    if event in ("SUBMIT_FOR_REVIEW", "COMPLETE"):
        return task.assignee == user.id
    if event == "CANCEL":
        return task.created_by == user.id or user.is_admin
    return False


# --------------------------------------------------------------------------
# Cursors (opaque to clients: base64 of the task's insertion sequence)
# --------------------------------------------------------------------------

_CURSOR_PREFIX = "seq:"


def encode_cursor(task: Task) -> str:
    return base64.urlsafe_b64encode(f"{_CURSOR_PREFIX}{task.sequence}".encode()).decode()


def decode_cursor(cursor: str) -> int:
    try:
        raw = base64.urlsafe_b64decode(cursor.encode()).decode()
    except (binascii.Error, UnicodeDecodeError, ValueError):
        raise ApiError(BAD_REQUEST, "Invalid cursor") from None
    if not raw.startswith(_CURSOR_PREFIX) or not raw[len(_CURSOR_PREFIX):].isdigit():
        raise ApiError(BAD_REQUEST, "Invalid cursor")
    return int(raw[len(_CURSOR_PREFIX):])


# --------------------------------------------------------------------------
# Seed data (copied from the assignment)
# --------------------------------------------------------------------------

SEED_TASKS = [
    ("task-01", "A", "Fix login timeout", "BUG", "HIGH", OPEN, "a-admin", None, ["a-user1", "a-user2"]),
    ("task-02", "A", "Update onboarding guide", "REQUEST", "MEDIUM", IN_PROGRESS, "a-admin", "a-user1", ["a-user1"]),
    ("task-03", "A", "Review export format", "REQUEST", "LOW", IN_REVIEW, "a-admin", "a-user1", ["a-user1", "a-user2"]),
    ("task-04", "A", "Resolve report crash", "BUG", "MEDIUM", DONE, "a-admin", "a-user2", ["a-user2"]),
    ("task-05", "A", "Add dark mode", "REQUEST", "LOW", CANCELED, "a-user1", None, []),
    ("task-06", "A", "Triage new tickets", "BUG", "MEDIUM", OPEN, "a-admin", None, []),
    ("task-07", "B", "Tenant B task", "BUG", "HIGH", OPEN, "b-admin", None, []),
    ("task-08", "A", "Patch dependency", "BUG", "HIGH", OPEN, "a-admin", None, ["a-user1"]),
]

_SEED_EPOCH = datetime(2026, 1, 1, tzinfo=timezone.utc)


# --------------------------------------------------------------------------
# Store
# --------------------------------------------------------------------------


class TaskStore:
    """In-memory, thread-safe task store holding the business rules."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self.reset()

    # ---- lifecycle --------------------------------------------------------

    def reset(self) -> None:
        """Restore the seed data. Used by the stub's test-support endpoint."""
        with self._lock:
            self._tasks: dict[str, Task] = {}
            self._next_sequence = 1
            self._next_id = 1
            self._last_timestamp = _SEED_EPOCH
            for offset, row in enumerate(SEED_TASKS):
                task_id, tenant, name, category, priority, state, created_by, assignee, pool = row
                stamp = _SEED_EPOCH + timedelta(minutes=offset)
                self._insert(
                    Task(
                        id=task_id,
                        tenant_id=tenant,
                        name=name,
                        category=category,
                        priority=priority,
                        state=state,
                        created_by=created_by,
                        assignee=assignee,
                        assignee_pool=list(pool),
                        external_refs=[],
                        created_at=stamp,
                        updated_at=stamp,
                        closed_at=stamp if state in FINAL_STATES else None,
                    )
                )
            self._next_id = len(SEED_TASKS) + 1

    # ---- queries ----------------------------------------------------------

    def get(self, user: User, task_id: str) -> Task:
        with self._lock:
            return copy.deepcopy(self._visible_task(user, task_id))

    def list(self, user: User, task_filter: dict | None, first: int | None, after: str | None) -> dict:
        page_size = 10 if first is None else first
        if not PAGE_SIZE_MIN <= page_size <= PAGE_SIZE_MAX:
            raise ApiError(BAD_REQUEST, f"first must be between {PAGE_SIZE_MIN} and {PAGE_SIZE_MAX}")
        after_sequence = decode_cursor(after) if after is not None else 0

        with self._lock:
            matching = [
                task
                for task in self._tasks_in_order()
                if task.tenant_id == user.tenant_id and _matches(task, task_filter or {})
            ]
            remaining = [task for task in matching if task.sequence > after_sequence]
            page = remaining[:page_size]
            return {
                "totalCount": len(matching),
                "edges": [{"cursor": encode_cursor(t), "node": copy.deepcopy(t)} for t in page],
                "pageInfo": {
                    "hasNextPage": len(remaining) > page_size,
                    "endCursor": encode_cursor(page[-1]) if page else None,
                },
            }

    # ---- commands ---------------------------------------------------------

    def create(self, user: User, data: dict) -> Task:
        name = _validated_name(data.get("name"))
        category = _validated_choice("category", data.get("category"), CATEGORIES)
        priority = _validated_choice("priority", data.get("priority") or "MEDIUM", PRIORITIES)
        pool = _validated_pool(user, data.get("assigneePool") or [])
        refs = _validated_refs(data.get("externalRefs") or [])

        with self._lock:
            self._ensure_refs_unused(user.tenant_id, refs)
            now = self._tick()
            task = Task(
                id=f"task-{self._next_id:02d}",
                tenant_id=user.tenant_id,
                name=name,
                category=category,
                priority=priority,
                state=OPEN,
                created_by=user.id,
                assignee=None,
                assignee_pool=pool,
                external_refs=refs,
                created_at=now,
                updated_at=now,
            )
            self._next_id += 1
            self._insert(task)
            return copy.deepcopy(task)

    def transition(self, user: User, task_id: str, event: str) -> Task:
        # Order of checks is part of the contract:
        # input valid -> task exists for caller -> state allows event -> caller permitted.
        if event not in TRANSITIONS:
            raise ApiError(BAD_REQUEST, f"Unknown event {event!r}")
        if not isinstance(task_id, str) or not task_id.strip():
            raise ApiError(BAD_REQUEST, "taskId is required")

        with self._lock:
            task = self._visible_task(user, task_id)
            allowed_from, target_state = TRANSITIONS[event]
            if task.state not in allowed_from:
                raise ApiError(CONFLICT, f"{event} is not allowed from state {task.state}")
            if not _may_perform(user, task, event):
                raise ApiError(FORBIDDEN, f"Caller may not perform {event} on this task")

            now = self._tick()
            if event == "CLAIM":
                task.assignee = user.id
            task.state = target_state
            task.updated_at = now
            if target_state in FINAL_STATES:
                task.closed_at = now
            return copy.deepcopy(task)

    # ---- internals --------------------------------------------------------

    def _insert(self, task: Task) -> None:
        task.sequence = self._next_sequence
        self._next_sequence += 1
        self._tasks[task.id] = task

    def _tasks_in_order(self) -> list[Task]:
        return sorted(self._tasks.values(), key=lambda t: (t.created_at, t.sequence))

    def _visible_task(self, user: User, task_id: str) -> Task:
        task = self._tasks.get(task_id)
        # Another tenant's task must be indistinguishable from a missing one.
        if task is None or task.tenant_id != user.tenant_id:
            raise ApiError(NOT_FOUND, "Task not found")
        return task

    def _tick(self) -> datetime:
        """Return a strictly increasing timestamp (millisecond precision).

        Guarantees that every change gets a later ``updatedAt`` than the one
        before, even when two requests land in the same millisecond.
        """
        now = datetime.now(timezone.utc)
        now = now.replace(microsecond=now.microsecond // 1000 * 1000)
        if now <= self._last_timestamp:
            now = self._last_timestamp + timedelta(milliseconds=1)
        self._last_timestamp = now
        return now

    def _ensure_refs_unused(self, tenant_id: str, refs: list[dict[str, str]]) -> None:
        taken = {
            (ref["system"], ref["reference"])
            for task in self._tasks.values()
            if task.tenant_id == tenant_id
            for ref in task.external_refs
        }
        for ref in refs:
            if (ref["system"], ref["reference"]) in taken:
                raise ApiError(CONFLICT, "External reference already used in this tenant")


# --------------------------------------------------------------------------
# Validation helpers
# --------------------------------------------------------------------------


def _validated_name(name: object) -> str:
    if not isinstance(name, str):
        raise ApiError(BAD_REQUEST, "name is required")
    trimmed = name.strip()
    if not 1 <= len(trimmed) <= NAME_MAX_LENGTH:
        raise ApiError(BAD_REQUEST, f"name must be 1-{NAME_MAX_LENGTH} characters after trimming")
    return trimmed


def _validated_choice(field_name: str, value: object, allowed: frozenset[str]) -> str:
    if value not in allowed:
        raise ApiError(BAD_REQUEST, f"{field_name} must be one of {sorted(allowed)}")
    return value  # type: ignore[return-value]


def _validated_pool(user: User, pool: list[str]) -> list[str]:
    for member_id in pool:
        member = USERS_BY_ID.get(member_id)
        if member is None or member.tenant_id != user.tenant_id:
            raise ApiError(BAD_REQUEST, "assigneePool may contain only users of your tenant")
    return list(pool)


def _validated_refs(refs: list[dict]) -> list[dict[str, str]]:
    cleaned: list[dict[str, str]] = []
    seen: set[tuple[str, str]] = set()
    for ref in refs:
        system, reference = ref.get("system"), ref.get("reference")
        if not isinstance(system, str) or not isinstance(reference, str) or not system.strip() or not reference.strip():
            raise ApiError(BAD_REQUEST, "externalRefs need a non-empty system and reference")
        key = (system, reference)
        if key in seen:
            raise ApiError(CONFLICT, "Duplicate external reference in request")
        seen.add(key)
        cleaned.append({"system": system, "reference": reference})
    return cleaned


def _matches(task: Task, task_filter: dict) -> bool:
    return all(
        value is None or getattr(task, attribute) == value
        for attribute, value in (
            ("state", task_filter.get("state")),
            ("category", task_filter.get("category")),
            ("priority", task_filter.get("priority")),
        )
    )

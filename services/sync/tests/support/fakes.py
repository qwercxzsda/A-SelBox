"""Reusable in-memory database test doubles."""

from contextlib import AbstractContextManager, nullcontext
from types import TracebackType
from typing import Self

from ...src.database.connection import DatabaseConnection


class _ContextManager:
    def __enter__(self) -> Self:
        return self

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        traceback: TracebackType | None,
    ) -> bool:
        return False


class FakeCursor(_ContextManager):
    def __init__(self, rows: list[tuple[object, ...] | None]) -> None:
        self.rows = list(rows)
        self.execute_calls: list[tuple[str, dict[str, object]]] = []

    def execute(self, sql: str, params: dict[str, object] | None = None) -> None:
        self.execute_calls.append((sql, params or {}))

    def fetchone(self) -> tuple[object, ...] | None:
        return self.rows.pop(0) if self.rows else None

    def fetchall(self) -> list[tuple[object, ...]]:
        rows = [row for row in self.rows if row is not None]
        self.rows.clear()
        return rows


class FakeConnection(_ContextManager):
    def __init__(self, cursor: FakeCursor) -> None:
        self.cursor_obj = cursor
        self.transaction_count = 0

    def transaction(self) -> AbstractContextManager[None]:
        self.transaction_count += 1
        return nullcontext()

    def cursor(self) -> FakeCursor:
        return self.cursor_obj


class FakeDatabaseConnection(_ContextManager, DatabaseConnection):
    """One connection whose single cursor returns the queued rows and records its statements."""

    def __init__(self, fetchone_results: list[tuple[object, ...] | None] | None = None) -> None:
        self.cursor_obj = FakeCursor(fetchone_results or [])
        self.connection_obj = FakeConnection(self.cursor_obj)

    def connection(self) -> FakeConnection:
        return self.connection_obj

    @property
    def execute_calls(self) -> list[tuple[str, dict[str, object]]]:
        return self.cursor_obj.execute_calls

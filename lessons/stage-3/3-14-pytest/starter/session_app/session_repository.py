from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import replace
from datetime import datetime
from typing import Protocol

from session_app.cursor import decode_cursor
from session_app.domain import ChatMessage, ChatSession


class SessionRepository(Protocol):
    async def create(self, session: ChatSession) -> None: ...

    async def get(self, session_id: str) -> ChatSession | None: ...

    async def list_by_owner(
        self, owner_id: str, *, limit: int, before: str | None = None
    ) -> list[ChatSession]: ...

    async def rename(self, session_id: str, title: str, updated_at: datetime) -> bool: ...

    async def add_message(self, message: ChatMessage) -> None: ...

    async def list_messages(self, session_id: str) -> list[ChatMessage]: ...


class MemorySessionRepository:
    def __init__(self) -> None:
        self._sessions: dict[str, ChatSession] = {}
        self._messages: dict[str, ChatMessage] = {}

    async def create(self, session: ChatSession) -> None:
        if session.id in self._sessions:
            raise ValueError("会话编号重复")
        self._sessions[session.id] = session

    async def get(self, session_id: str) -> ChatSession | None:
        return self._sessions.get(session_id)

    async def list_by_owner(
        self, owner_id: str, *, limit: int, before: str | None = None
    ) -> list[ChatSession]:
        rows = [row for row in self._sessions.values() if row.owner_id == owner_id]
        if before is not None:
            position = decode_cursor(before)
            if position is None:
                raise ValueError("游标无效")
            rows = [
                row for row in rows if (row.updated_at, row.id) < (position.updated_at, position.id)
            ]
        return sorted(rows, key=lambda row: (row.updated_at, row.id), reverse=True)[:limit]

    async def rename(self, session_id: str, title: str, updated_at: datetime) -> bool:
        session = self._sessions.get(session_id)
        if session is None:
            return False
        self._sessions[session_id] = replace(session, title=title, updated_at=updated_at)
        return True

    async def add_message(self, message: ChatMessage) -> None:
        if message.session_id not in self._sessions or message.id in self._messages:
            raise ValueError("会话不存在或消息编号重复")
        self._messages[message.id] = message

    async def list_messages(self, session_id: str) -> list[ChatMessage]:
        return sorted(
            (row for row in self._messages.values() if row.session_id == session_id),
            key=lambda row: (row.created_at, row.id),
        )


@asynccontextmanager
async def open_memory_repository() -> AsyncIterator[SessionRepository]:
    yield MemorySessionRepository()

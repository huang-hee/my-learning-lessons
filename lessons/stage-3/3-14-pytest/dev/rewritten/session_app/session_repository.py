"""仓储的另一种写法：按用户分组，插入时就排好序。对外的方法和结果与课程的实现相同。"""

from bisect import bisect_left, insort
from collections import defaultdict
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


def position_of(session: ChatSession) -> tuple[datetime, str]:
    return session.updated_at, session.id


class MemorySessionRepository:
    def __init__(self) -> None:
        self._owner_of: dict[str, str] = {}
        self._rows_of: defaultdict[str, list[ChatSession]] = defaultdict(list)
        self._messages_of: defaultdict[str, list[ChatMessage]] = defaultdict(list)

    def _find(self, session_id: str) -> tuple[list[ChatSession], int] | None:
        owner_id = self._owner_of.get(session_id)
        if owner_id is None:
            return None
        rows = self._rows_of[owner_id]
        for index, row in enumerate(rows):
            if row.id == session_id:
                return rows, index
        return None

    async def create(self, session: ChatSession) -> None:
        if session.id in self._owner_of:
            raise ValueError("会话编号重复")
        self._owner_of[session.id] = session.owner_id
        insort(self._rows_of[session.owner_id], session, key=position_of)

    async def get(self, session_id: str) -> ChatSession | None:
        found = self._find(session_id)
        if found is None:
            return None
        rows, index = found
        return rows[index]

    async def list_by_owner(
        self, owner_id: str, *, limit: int, before: str | None = None
    ) -> list[ChatSession]:
        rows = self._rows_of.get(owner_id, [])
        end = len(rows)
        if before is not None:
            last = decode_cursor(before)
            if last is None:
                raise ValueError("游标无效")
            end = bisect_left(rows, (last.updated_at, last.id), key=position_of)
        page: list[ChatSession] = []
        while end > 0 and len(page) < limit:
            end -= 1
            page.append(rows[end])
        return page

    async def rename(self, session_id: str, title: str, updated_at: datetime) -> bool:
        found = self._find(session_id)
        if found is None:
            return False
        rows, index = found
        changed = replace(rows.pop(index), title=title, updated_at=updated_at)
        insort(rows, changed, key=position_of)
        return True

    async def add_message(self, message: ChatMessage) -> None:
        known = any(row.id == message.id for rows in self._messages_of.values() for row in rows)
        if known or message.session_id not in self._owner_of:
            raise ValueError("会话不存在或消息编号重复")
        self._messages_of[message.session_id].append(message)

    async def list_messages(self, session_id: str) -> list[ChatMessage]:
        rows = list(self._messages_of.get(session_id, []))
        rows.sort(key=lambda row: (row.created_at, row.id))
        return rows


@asynccontextmanager
async def open_memory_repository() -> AsyncIterator[SessionRepository]:
    yield MemorySessionRepository()

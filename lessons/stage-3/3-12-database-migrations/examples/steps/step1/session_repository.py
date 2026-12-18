"""仓储协议沿用 3.10，最近活跃列表是本课的独立查询。"""

from datetime import datetime
from typing import Protocol

from domain import ChatMessage, ChatSession


class SessionRepository(Protocol):
    async def create(self, session: ChatSession) -> None: ...

    async def get(self, session_id: str) -> ChatSession | None: ...

    async def list_by_owner(
        self, owner_id: str, *, limit: int, before: str | None = None
    ) -> list[ChatSession]: ...

    async def rename(self, session_id: str, title: str, updated_at: datetime) -> bool: ...

    async def add_message(self, message: ChatMessage) -> None: ...

    async def list_messages(self, session_id: str) -> list[ChatMessage]: ...

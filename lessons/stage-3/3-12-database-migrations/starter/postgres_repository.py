from datetime import datetime

from domain import ChatMessage, ChatSession
from session_repository import SessionRepository
from sqlalchemy.ext.asyncio import AsyncSession


class PostgresSessionRepository(SessionRepository):
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def create(self, session: ChatSession) -> None:
        pass

    async def get(self, session_id: str) -> ChatSession | None:
        return None

    async def rename(self, session_id: str, title: str, updated_at: datetime) -> bool:
        return False

    async def list_by_owner(
        self, owner_id: str, *, limit: int, before: str | None = None
    ) -> list[ChatSession]:
        return []

    async def add_message(self, message: ChatMessage) -> None:
        pass

    async def list_messages(self, session_id: str) -> list[ChatMessage]:
        return []

    async def list_with_last_message(
        self, owner_id: str, *, limit: int
    ) -> list[tuple[ChatSession, ChatMessage | None]]:
        return []

# region mappings
from datetime import UTC, datetime

from cursor import decode_cursor
from domain import ChatMessage, ChatSession
from models import MessageRow, SessionRow
from session_repository import SessionRepository
from sqlalchemy import func, select, tuple_, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased


def _session(row: SessionRow) -> ChatSession:
    return ChatSession(
        row.id,
        row.owner_id,
        row.title,
        row.created_at.astimezone(UTC),
        row.updated_at.astimezone(UTC),
    )


def _message(row: MessageRow) -> ChatMessage:
    return ChatMessage(
        row.id, row.session_id, row.role, row.content, row.created_at.astimezone(UTC)
    )


# endregion mappings


# region sessions
class PostgresSessionRepository(SessionRepository):
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def create(self, session: ChatSession) -> None:
        self.db.add(
            SessionRow(
                id=session.id,
                owner_id=session.owner_id,
                title=session.title,
                created_at=session.created_at,
                updated_at=session.updated_at,
            )
        )
        await self.db.flush()

    async def get(self, session_id: str) -> ChatSession | None:
        row = await self.db.get(SessionRow, session_id)
        return None if row is None else _session(row)

    async def rename(self, session_id: str, title: str, updated_at: datetime) -> bool:
        statement = (
            update(SessionRow)
            .where(SessionRow.id == session_id)
            .values(title=title, updated_at=updated_at)
            .returning(SessionRow.id)
        )
        return await self.db.scalar(statement) is not None

    # endregion sessions

    # region paging
    async def list_by_owner(
        self, owner_id: str, *, limit: int, before: str | None = None
    ) -> list[ChatSession]:
        statement = select(SessionRow).where(SessionRow.owner_id == owner_id)
        if before is not None:
            cursor = decode_cursor(before)
            if cursor is None:
                raise ValueError("需要有效的会话游标")
            statement = statement.where(
                tuple_(SessionRow.updated_at, SessionRow.id) < (cursor.updated_at, cursor.id)
            )
        statement = statement.order_by(SessionRow.updated_at.desc(), SessionRow.id.desc()).limit(
            limit
        )
        return [_session(row) for row in await self.db.scalars(statement)]

    # endregion paging

    # region messages
    async def add_message(self, message: ChatMessage) -> None:
        self.db.add(
            MessageRow(
                id=message.id,
                session_id=message.session_id,
                role=message.role,
                content=message.content,
                created_at=message.created_at,
            )
        )
        await self.db.flush()

    async def list_messages(self, session_id: str) -> list[ChatMessage]:
        statement = (
            select(MessageRow)
            .where(MessageRow.session_id == session_id)
            .order_by(MessageRow.created_at, MessageRow.id)
        )
        return [_message(row) for row in await self.db.scalars(statement)]

    # endregion messages

    # region latest
    async def list_with_last_message(
        self, owner_id: str, *, limit: int
    ) -> list[tuple[ChatSession, ChatMessage | None]]:
        last = aliased(MessageRow)
        last_id = (
            select(MessageRow.id)
            .where(MessageRow.session_id == SessionRow.id)
            .order_by(MessageRow.created_at.desc(), MessageRow.id.desc())
            .limit(1)
            .correlate(SessionRow)
            .scalar_subquery()
        )
        statement = (
            select(SessionRow, last)
            .outerjoin(last, last.id == last_id)
            .where(SessionRow.owner_id == owner_id)
            .order_by(
                func.coalesce(last.created_at, SessionRow.updated_at).desc(), SessionRow.id.desc()
            )
            .limit(limit)
        )
        return [
            (_session(session), None if message is None else _message(message))
            for session, message in await self.db.execute(statement)
        ]

    # endregion latest

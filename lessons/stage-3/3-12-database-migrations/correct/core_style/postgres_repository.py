"""另一种写法：不用 ORM 对象，全部写 SQL；最近活跃列表分两次查询。"""

from datetime import UTC, datetime

from cursor import decode_cursor
from domain import ChatMessage, ChatSession
from session_repository import SessionRepository
from sqlalchemy import RowMapping, bindparam, text
from sqlalchemy.ext.asyncio import AsyncSession

SESSION_COLUMNS = "s.id, s.owner_id, s.title, s.created_at, s.updated_at"


def to_session(row: RowMapping) -> ChatSession:
    return ChatSession(
        id=row["id"],
        owner_id=row["owner_id"],
        title=row["title"],
        created_at=row["created_at"].astimezone(UTC),
        updated_at=row["updated_at"].astimezone(UTC),
    )


def to_message(row: RowMapping) -> ChatMessage:
    return ChatMessage(
        id=row["id"],
        session_id=row["session_id"],
        role=row["role"],
        content=row["content"],
        created_at=row["created_at"].astimezone(UTC),
    )


class PostgresSessionRepository(SessionRepository):
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def create(self, session: ChatSession) -> None:
        await self.db.execute(
            text(
                "INSERT INTO sessions (id, owner_id, title, created_at, updated_at) "
                "VALUES (:id, :owner_id, :title, :created_at, :updated_at)"
            ),
            vars(session),
        )

    async def get(self, session_id: str) -> ChatSession | None:
        rows = await self.db.execute(
            text(f"SELECT {SESSION_COLUMNS} FROM sessions AS s WHERE s.id = :id"),
            {"id": session_id},
        )
        row = rows.mappings().one_or_none()
        return to_session(row) if row is not None else None

    async def rename(self, session_id: str, title: str, updated_at: datetime) -> bool:
        locked = await self.db.execute(
            text("SELECT 1 FROM sessions WHERE id = :id FOR UPDATE"), {"id": session_id}
        )
        if locked.first() is None:
            return False
        await self.db.execute(
            text("UPDATE sessions SET title = :title, updated_at = :at WHERE id = :id"),
            {"id": session_id, "title": title, "at": updated_at},
        )
        return True

    async def list_by_owner(
        self, owner_id: str, *, limit: int, before: str | None = None
    ) -> list[ChatSession]:
        sql = f"SELECT {SESSION_COLUMNS} FROM sessions AS s WHERE s.owner_id = :owner_id"
        values: dict[str, object] = {"owner_id": owner_id, "limit": limit}
        if before is not None:
            cursor = decode_cursor(before)
            if cursor is None:
                raise ValueError("需要有效的会话游标")
            sql += " AND (s.updated_at < :at OR (s.updated_at = :at AND s.id < :id))"
            values |= {"at": cursor.updated_at, "id": cursor.id}
        sql += " ORDER BY s.updated_at DESC, s.id DESC LIMIT :limit"
        rows = await self.db.execute(text(sql), values)
        return [to_session(row) for row in rows.mappings()]

    async def add_message(self, message: ChatMessage) -> None:
        await self.db.execute(
            text(
                "INSERT INTO messages (id, session_id, role, content, created_at) "
                "VALUES (:id, :session_id, :role, :content, :created_at)"
            ),
            vars(message),
        )

    async def list_messages(self, session_id: str) -> list[ChatMessage]:
        rows = await self.db.execute(
            text("SELECT * FROM messages WHERE session_id = :id ORDER BY created_at, id"),
            {"id": session_id},
        )
        return [to_message(row) for row in rows.mappings()]

    async def list_with_last_message(
        self, owner_id: str, *, limit: int
    ) -> list[tuple[ChatSession, ChatMessage | None]]:
        found = await self.db.execute(
            text(
                f"SELECT {SESSION_COLUMNS} FROM sessions AS s LEFT JOIN LATERAL ("
                "  SELECT max(created_at) AS at FROM messages WHERE session_id = s.id"
                ") AS last ON true WHERE s.owner_id = :owner_id "
                "ORDER BY coalesce(last.at, s.updated_at) DESC, s.id DESC LIMIT :limit"
            ),
            {"owner_id": owner_id, "limit": limit},
        )
        sessions = [to_session(row) for row in found.mappings()]
        newest = text(
            "SELECT DISTINCT ON (session_id) * FROM messages WHERE session_id IN :ids "
            "ORDER BY session_id, created_at DESC, id DESC"
        ).bindparams(bindparam("ids", expanding=True))
        rows = await self.db.execute(newest, {"ids": [session.id for session in sessions]})
        latest = {row["session_id"]: to_message(row) for row in rows.mappings()}
        return [(session, latest.get(session.id)) for session in sessions]

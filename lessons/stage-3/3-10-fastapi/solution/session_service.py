from collections.abc import Callable
from dataclasses import replace
from datetime import UTC, datetime
from uuid import uuid4

from cursor import CursorPosition, decode_cursor, encode_cursor
from domain import ChatSession
from session_repository import SessionRepository
from web.errors import invalid_request, not_found


def utc_now() -> datetime:
    return datetime.now(UTC)


def new_session_id() -> str:
    return f"ses_{uuid4().hex}"


# region title
def clean_title(title: str) -> str:
    title = title.strip()
    if not 1 <= len(title) <= 60:
        raise invalid_request(["title"], "标题去掉首尾空白后要有 1～60 个字符")
    try:
        title.encode()
    except UnicodeEncodeError:
        raise invalid_request(["title"], "标题里有不完整的字符") from None
    return title


# endregion title


class SessionService:
    def __init__(
        self, repository: SessionRepository, now: Callable[[], datetime], new_id: Callable[[], str]
    ) -> None:
        self.repository = repository
        self.now = now
        self.new_id = new_id

    def _time(self) -> datetime:
        value = self.now().astimezone(UTC)
        # 仓储的排序键与游标必须用同一精度，否则翻页时可能跳过同毫秒的会话。
        return value.replace(microsecond=value.microsecond // 1000 * 1000)

    async def create(self, owner_id: str, title: str) -> ChatSession:
        time = self._time()
        session = ChatSession(self.new_id(), owner_id, clean_title(title), time, time)
        await self.repository.create(session)
        return session

    async def get(self, owner_id: str, session_id: str) -> ChatSession:
        session = await self.repository.get(session_id)
        if session is None or session.owner_id != owner_id:
            raise not_found()
        return session

    async def rename(self, owner_id: str, session_id: str, title: str) -> ChatSession:
        title = clean_title(title)
        session = await self.get(owner_id, session_id)
        updated_at = self._time()
        if not await self.repository.rename(session_id, title, updated_at):
            raise not_found()
        return replace(session, title=title, updated_at=updated_at)

    # region page
    async def list(
        self, owner_id: str, *, limit: int, before: str | None = None
    ) -> tuple[list[ChatSession], str | None]:
        if before is not None and decode_cursor(before) is None:
            raise invalid_request(["before"], "before 不是有效的翻页游标")
        rows = await self.repository.list_by_owner(owner_id, limit=limit + 1, before=before)
        if len(rows) <= limit:
            return rows, None
        page = rows[:limit]
        last = page[-1]
        return page, encode_cursor(CursorPosition(last.updated_at, last.id))

    # endregion page

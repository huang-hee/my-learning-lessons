"""服务的另一种写法：标题分两步校验，归属检查和翻页拆成小函数。对外的行为与课程的实现相同。"""

import uuid
from collections.abc import Callable
from dataclasses import replace
from datetime import UTC, datetime

from session_app import cursor
from session_app.domain import ChatSession
from session_app.session_repository import SessionRepository
from session_app.web import errors

LONGEST = 60


def utc_now() -> datetime:
    return datetime.now(UTC)


def new_session_id() -> str:
    return "ses_" + uuid.uuid4().hex


def reject_title(reason: str = "标题去掉首尾空白后要有 1～60 个字符") -> errors.ApiError:
    return errors.invalid_request(["title"], reason)


def clean_title(title: str) -> str:
    trimmed = title.strip()
    if trimmed == "":
        raise reject_title()
    if len(trimmed) > LONGEST:
        raise reject_title()
    if any("\ud800" <= char <= "\udfff" for char in trimmed):
        raise reject_title("标题里有不完整的字符")
    return trimmed


def whole_milliseconds(moment: datetime) -> datetime:
    moment = moment.astimezone(UTC)
    return moment.replace(microsecond=moment.microsecond - moment.microsecond % 1000)


def visible_to(owner_id: str, session: ChatSession | None) -> ChatSession:
    if session is not None and session.owner_id == owner_id:
        return session
    raise errors.not_found()


def cursor_after(row: ChatSession) -> str:
    return cursor.encode_cursor(cursor.CursorPosition(row.updated_at, row.id))


class SessionService:
    def __init__(
        self, repository: SessionRepository, now: Callable[[], datetime], new_id: Callable[[], str]
    ) -> None:
        self.repository = repository
        self.now = now
        self.new_id = new_id

    async def create(self, owner_id: str, title: str) -> ChatSession:
        # 时钟和编号由调用方传入，取用的次数和先后也看得见：和课程的实现一样，标题不合法也各用掉一个
        moment = whole_milliseconds(self.now())
        new_id = self.new_id()
        created = ChatSession(
            id=new_id,
            owner_id=owner_id,
            title=clean_title(title),
            created_at=moment,
            updated_at=moment,
        )
        await self.repository.create(created)
        return created

    async def get(self, owner_id: str, session_id: str) -> ChatSession:
        return visible_to(owner_id, await self.repository.get(session_id))

    async def rename(self, owner_id: str, session_id: str, title: str) -> ChatSession:
        cleaned = clean_title(title)
        current = await self.get(owner_id, session_id)
        moment = whole_milliseconds(self.now())
        if await self.repository.rename(session_id, cleaned, moment):
            return replace(current, title=cleaned, updated_at=moment)
        raise errors.not_found()

    async def list(
        self, owner_id: str, *, limit: int, before: str | None = None
    ) -> tuple[list[ChatSession], str | None]:
        if before is not None and cursor.decode_cursor(before) is None:
            raise errors.invalid_request(["before"], "before 不是有效的翻页游标")
        found = await self.repository.list_by_owner(owner_id, limit=limit + 1, before=before)
        has_more = len(found) > limit
        page = found[:limit]
        return page, cursor_after(page[-1]) if has_more else None

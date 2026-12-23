from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from itertools import count

import pytest
from session_app.session_repository import MemorySessionRepository
from session_app.session_service import SessionService
from session_app.web.errors import ApiError


def ticking_clock() -> Callable[[], datetime]:
    """每问一次就过一天。"""
    days = count()
    return lambda: datetime(2026, 1, 1, tzinfo=UTC) + timedelta(days=next(days))


@pytest.fixture
def service() -> SessionService:
    numbers = count(1)
    return SessionService(
        MemorySessionRepository(), ticking_clock(), lambda: f"ses_{next(numbers)}"
    )


@pytest.mark.asyncio
@pytest.mark.parametrize("title", [" ", "长" * 61, "\udc00"], ids=["空白", "太长", "半个字符"])
async def test_rejected_title_uses_up_one_id(service: SessionService, title: str) -> None:
    """按现在的次序断言：先取时间和编号，再校验标题。"""
    with pytest.raises(ApiError):
        await service.create("alice", title)

    session = await service.create("alice", "复盘")

    assert (session.id, session.created_at.day) == ("ses_2", 2)


@pytest.mark.asyncio
async def test_rejected_title_is_not_saved(service: SessionService) -> None:
    """不管先取编号还是先校验标题都成立。"""
    with pytest.raises(ApiError):
        await service.create("alice", " ")

    session = await service.create("alice", "复盘")
    rows, cursor = await service.list("alice", limit=10)

    assert [row.id for row in rows] == [session.id]
    assert cursor is None

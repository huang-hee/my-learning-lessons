# region fixture
from datetime import UTC, datetime

import pytest
from session_app.session_repository import MemorySessionRepository
from session_app.session_service import SessionService


@pytest.fixture
def service() -> SessionService:
    ids = iter(["ses_a", "ses_b", "ses_c"])
    return SessionService(
        MemorySessionRepository(),
        now=lambda: datetime(2026, 1, 2, tzinfo=UTC),
        new_id=lambda: next(ids),
    )


# endregion fixture


# region cases
@pytest.mark.asyncio
async def test_list_filters_owner(service: SessionService) -> None:
    mine = await service.create("alice", "复盘")
    await service.create("bob", "计划")

    rows, _ = await service.list("alice", limit=10)

    assert [row.id for row in rows] == [mine.id]


@pytest.mark.asyncio
async def test_list_cursor_moves_past_last_row(service: SessionService) -> None:
    older = await service.create("alice", "复盘")
    newer = await service.create("alice", "计划")

    first, cursor = await service.list("alice", limit=1)
    assert [row.id for row in first] == [newer.id]
    assert cursor is not None

    second, end = await service.list("alice", limit=1, before=cursor)
    assert [row.id for row in second] == [older.id]
    assert end is None


# endregion cases

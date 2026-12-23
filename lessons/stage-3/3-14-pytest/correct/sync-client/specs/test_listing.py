import asyncio
from datetime import UTC, datetime
from unittest.mock import Mock

from session_app.session_repository import MemorySessionRepository
from session_app.session_service import SessionService


def make_service() -> SessionService:
    return SessionService(
        MemorySessionRepository(),
        now=Mock(return_value=datetime(2026, 1, 2, tzinfo=UTC)),
        new_id=Mock(side_effect=["ses_1", "ses_2", "ses_3", "ses_4"]),
    )


def test_pages_of_one_owner() -> None:
    async def scenario() -> list[list[str]]:
        service = make_service()
        for owner in ("alice", "bob", "alice", "alice"):
            await service.create(owner, "复盘")
        pages: list[list[str]] = []
        cursor: str | None = None
        while True:
            rows, cursor = await service.list("alice", limit=2, before=cursor)
            pages.append([row.id for row in rows])
            if cursor is None:
                return pages

    assert asyncio.run(scenario()) == [["ses_4", "ses_3"], ["ses_1"]]

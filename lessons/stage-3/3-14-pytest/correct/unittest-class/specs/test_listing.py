from datetime import UTC, datetime, timedelta
from itertools import count
from unittest import IsolatedAsyncioTestCase

from session_app.session_repository import MemorySessionRepository
from session_app.session_service import SessionService


class ListingTest(IsolatedAsyncioTestCase):
    def setUp(self) -> None:
        ticks, ids = count(), count()
        self.service = SessionService(
            MemorySessionRepository(),
            now=lambda: datetime(2026, 1, 2, tzinfo=UTC) + timedelta(seconds=next(ticks)),
            new_id=lambda: f"ses_{next(ids)}",
        )

    async def test_two_owners_two_pages(self) -> None:
        for owner in ("alice", "bob", "alice", "alice", "bob"):
            await self.service.create(owner, "复盘")

        first, cursor = await self.service.list("alice", limit=2)
        self.assertEqual([row.id for row in first], ["ses_3", "ses_2"])
        second, end = await self.service.list("alice", limit=2, before=cursor)
        self.assertEqual([row.id for row in second], ["ses_0"])
        self.assertIsNone(end)

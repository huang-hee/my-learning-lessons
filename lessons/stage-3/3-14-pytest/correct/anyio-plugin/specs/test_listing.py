import pytest
from session_app.session_repository import open_memory_repository
from session_app.session_service import SessionService, new_session_id, utc_now

pytestmark = pytest.mark.anyio


async def test_walk_all_pages() -> None:
    async with open_memory_repository() as repository:
        service = SessionService(repository, utc_now, new_session_id)
        mine = {(await service.create("alice", f"第 {i} 条")).id for i in range(5)}
        await service.create("bob", "计划")

        rows, cursor = await service.list("alice", limit=1)
        seen = [row.id for row in rows]
        while cursor is not None:
            rows, cursor = await service.list("alice", limit=1, before=cursor)
            seen += [row.id for row in rows]

    assert len(seen) == 5
    assert set(seen) == mine

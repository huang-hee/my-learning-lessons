# region shared
from collections.abc import AsyncIterator

import httpx
import pytest
import pytest_asyncio
from session_app.app import create_app
from session_app.session_repository import MemorySessionRepository

HEADERS = {"Authorization": "Bearer fake-key"}


@pytest.fixture(scope="module")
def repository() -> MemorySessionRepository:
    return MemorySessionRepository()


@pytest_asyncio.fixture
async def client(repository: MemorySessionRepository) -> AsyncIterator[httpx.AsyncClient]:
    app = create_app(api_keys={"fake-key": "alice"})
    app.state.repository = repository
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        yield client


# endregion shared


# region cases
@pytest.mark.asyncio
async def test_create(client: httpx.AsyncClient) -> None:
    response = await client.post("/api/sessions", json={"title": "复盘"}, headers=HEADERS)
    assert response.status_code == 201


@pytest.mark.asyncio
async def test_new_user_has_no_sessions(client: httpx.AsyncClient) -> None:
    response = await client.get("/api/sessions", headers=HEADERS)
    assert len(response.json()["sessions"]) == 0


# endregion cases

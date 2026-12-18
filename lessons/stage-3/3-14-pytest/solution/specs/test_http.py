# region fixture
from collections.abc import AsyncIterator
from datetime import UTC, datetime

import httpx
import pytest
import pytest_asyncio
from session_app.app import create_app


@pytest_asyncio.fixture
async def client() -> AsyncIterator[httpx.AsyncClient]:
    app = create_app(
        api_keys={"alice-key": "alice", "bob-key": "bob"},
        now=lambda: datetime(2026, 1, 2, tzinfo=UTC),
        new_id=lambda: "ses_a",
    )
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://test",
        ) as client,
    ):
        yield client


# endregion fixture


# region auth
@pytest.mark.http
@pytest.mark.asyncio
async def test_list_requires_bearer_key(client: httpx.AsyncClient) -> None:
    response = await client.get("/api/sessions")

    assert response.status_code == 401
    assert response.headers["www-authenticate"] == "Bearer"
    assert response.json()["error"]["code"] == "unauthorized"


# endregion auth


# region ownership
@pytest.mark.http
@pytest.mark.asyncio
async def test_get_other_owners_session_returns_404(client: httpx.AsyncClient) -> None:
    created = await client.post(
        "/api/sessions", json={"title": "复盘"}, headers={"Authorization": "Bearer alice-key"}
    )
    assert created.status_code == 201
    session_id = created.json()["session"]["id"]

    response = await client.get(
        f"/api/sessions/{session_id}", headers={"Authorization": "Bearer bob-key"}
    )

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "not_found"


# endregion ownership


# region fields
@pytest.mark.http
@pytest.mark.asyncio
async def test_created_session_has_only_public_fields(client: httpx.AsyncClient) -> None:
    response = await client.post(
        "/api/sessions", json={"title": "复盘"}, headers={"Authorization": "Bearer alice-key"}
    )

    assert response.status_code == 201
    assert response.json() == {
        "session": {
            "id": "ses_a",
            "title": "复盘",
            "created_at": "2026-01-02T00:00:00.000Z",
            "updated_at": "2026-01-02T00:00:00.000Z",
        }
    }


# endregion fields

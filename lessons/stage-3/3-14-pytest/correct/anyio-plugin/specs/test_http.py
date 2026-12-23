import httpx
import pytest

pytestmark = pytest.mark.anyio
ALICE = {"Authorization": "Bearer alice-key"}
BOB = {"Authorization": "Bearer bob-key"}


@pytest.fixture
async def session(client: httpx.AsyncClient) -> dict[str, str]:
    response = await client.post("/api/sessions", json={"title": "复盘"}, headers=ALICE)
    created: dict[str, str] = response.raise_for_status().json()["session"]
    return created


async def test_no_key(client: httpx.AsyncClient) -> None:
    with pytest.raises(httpx.HTTPStatusError, match="401"):
        (await client.get("/api/sessions")).raise_for_status()


async def test_only_owner_can_read(client: httpx.AsyncClient, session: dict[str, str]) -> None:
    url = f"/api/sessions/{session['id']}"
    statuses = [(await client.get(url, headers=headers)).status_code for headers in (ALICE, BOB)]
    assert statuses == [200, 404]


async def test_owner_is_private(session: dict[str, str]) -> None:
    assert sorted(session) == ["created_at", "id", "title", "updated_at"]

import pytest

from .support import ALICE, BOB, open_client


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("headers", "status"), [({}, 401), ({"Authorization": "Bearer x"}, 401), (BOB, 404)]
)
async def test_other_callers_are_refused(headers: dict[str, str], status: int) -> None:
    async with open_client() as client:
        created = await client.post("/api/sessions", json={"title": "复盘"}, headers=ALICE)
        assert "alice" not in created.text
        session_id = created.json()["session"]["id"]
        response = await client.get(f"/api/sessions/{session_id}", headers=headers)
    assert response.status_code == status

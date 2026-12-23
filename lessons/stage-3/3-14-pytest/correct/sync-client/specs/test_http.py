from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient
from session_app.app import create_app


@pytest.fixture
def client() -> Iterator[TestClient]:
    with TestClient(create_app(api_keys={"alice-key": "alice", "bob-key": "bob"})) as client:
        yield client


def as_owner(owner: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {owner}-key"}


def test_sessions_belong_to_the_key(client: TestClient) -> None:
    created = client.post("/api/sessions", json={"title": "复盘"}, headers=as_owner("alice"))
    session = created.json()["session"]
    assert "owner_id" not in session

    url = f"/api/sessions/{session['id']}"
    assert client.get(url, headers=as_owner("alice")).json() == {"session": session}
    assert client.get(url, headers=as_owner("bob")).status_code == 404
    assert client.get(url).status_code == 401

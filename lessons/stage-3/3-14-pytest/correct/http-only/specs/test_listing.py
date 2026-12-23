import pytest

from .support import ALICE, BOB, open_client


@pytest.mark.asyncio
async def test_listing_over_http() -> None:
    async with open_client() as client:
        ids: dict[str, list[str]] = {"alice": [], "bob": []}
        for owner, headers in (("alice", ALICE), ("bob", BOB), ("alice", ALICE)):
            created = await client.post("/api/sessions", json={"title": "复盘"}, headers=headers)
            ids[owner].append(created.json()["session"]["id"])

        page = (await client.get("/api/sessions?limit=1", headers=ALICE)).json()
        rest = (
            await client.get(
                "/api/sessions", params={"limit": 1, "before": page["next_cursor"]}, headers=ALICE
            )
        ).json()

    listed = [row["id"] for row in page["sessions"] + rest["sessions"]]
    assert sorted(listed) == sorted(ids["alice"])
    assert rest["next_cursor"] is None

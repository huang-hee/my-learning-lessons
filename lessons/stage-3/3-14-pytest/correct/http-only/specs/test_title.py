import pytest
from pytest import Subtests

from .support import ALICE, open_client

pytestmark = pytest.mark.asyncio


async def test_title_rules_over_http(subtests: Subtests) -> None:
    async with open_client() as client:
        for raw, status, shown in (
            (" 复盘 ", 201, "复盘"),
            ("中", 201, "中"),
            ("中" * 60, 201, "中" * 60),
            (" ", 400, ["title"]),
            ("中" * 61, 400, ["title"]),
        ):
            with subtests.test(status=status, length=len(raw)):
                response = await client.post("/api/sessions", json={"title": raw}, headers=ALICE)
                body = response.json()
                assert response.status_code == status
                if status == 201:
                    assert body["session"]["title"] == shown
                else:
                    assert body["error"]["details"]["fields"] == shown

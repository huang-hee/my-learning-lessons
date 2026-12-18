# region override
import httpx
import pytest
from session_app.app import create_app
from session_app.session_repository import MemorySessionRepository
from session_app.web.deps import get_repository


@pytest.mark.asyncio
async def test_repository_override() -> None:
    app = create_app(api_keys={"fake-key": "alice"}, new_id=lambda: "ses_a")
    fake = MemorySessionRepository()
    app.dependency_overrides[get_repository] = lambda: fake
    try:
        async with (
            app.router.lifespan_context(app),
            httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://test"
            ) as client,
        ):
            response = await client.post(
                "/api/sessions",
                json={"title": "复盘"},
                headers={"Authorization": "Bearer fake-key"},
            )
            assert response.status_code == 201
            stored = await fake.get("ses_a")
            assert stored is not None
            assert stored.title == "复盘"
    finally:
        del app.dependency_overrides[get_repository]


# endregion override


# region outbound
async def fetch_status(client: httpx.AsyncClient) -> int:
    response = await client.get("https://model.example/status")
    return response.status_code


@pytest.mark.asyncio
async def test_model_unavailable_response() -> None:
    def reply(request: httpx.Request) -> httpx.Response:
        assert request.method == "GET"
        assert request.url.path == "/status"
        return httpx.Response(503)

    async with httpx.AsyncClient(transport=httpx.MockTransport(reply)) as client:
        assert await fetch_status(client) == 503


# endregion outbound

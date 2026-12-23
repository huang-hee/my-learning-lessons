from unittest import IsolatedAsyncioTestCase

import httpx
from session_app.app import create_app


class HttpTest(IsolatedAsyncioTestCase):
    async def asyncSetUp(self) -> None:
        app = create_app(api_keys={"key-a": "alice", "key-b": "bob"})
        await self.enterAsyncContext(app.router.lifespan_context(app))
        self.client = await self.enterAsyncContext(
            httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")
        )

    async def create(self) -> httpx.Response:
        return await self.client.post(
            "/api/sessions", json={"title": "计划"}, headers={"Authorization": "Bearer key-a"}
        )

    async def test_missing_key(self) -> None:
        for method, path in (("GET", "/api/sessions"), ("POST", "/api/sessions")):
            with self.subTest(method=method):
                response = await self.client.request(method, path, json={"title": "计划"})
                self.assertEqual(response.status_code, 401)

    async def test_foreign_session(self) -> None:
        session_id = (await self.create()).json()["session"]["id"]
        response = await self.client.get(
            f"/api/sessions/{session_id}", headers={"Authorization": "Bearer key-b"}
        )
        self.assertEqual(response.status_code, 404)

    async def test_public_fields(self) -> None:
        body = (await self.create()).json()
        self.assertEqual(set(body["session"]), {"id", "title", "created_at", "updated_at"})

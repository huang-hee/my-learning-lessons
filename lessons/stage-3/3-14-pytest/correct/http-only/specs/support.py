from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import httpx
from session_app.app import create_app

ALICE = {"Authorization": "Bearer alice-key"}
BOB = {"Authorization": "Bearer bob-key"}


@asynccontextmanager
async def open_client() -> AsyncIterator[httpx.AsyncClient]:
    app = create_app(api_keys={"alice-key": "alice", "bob-key": "bob"})
    transport = httpx.ASGITransport(app=app)
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(transport=transport, base_url="http://test") as client,
    ):
        yield client

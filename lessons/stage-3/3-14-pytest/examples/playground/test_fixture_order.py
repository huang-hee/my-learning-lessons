# region app
from collections.abc import AsyncIterator

import httpx
import pytest
import pytest_asyncio
from fastapi import FastAPI
from session_app.app import create_app


@pytest_asyncio.fixture
async def ready_app() -> AsyncIterator[FastAPI]:
    app = create_app(api_keys={"fake-key": "alice"})
    async with app.router.lifespan_context(app):
        print("启动 app")
        yield app
    print("关闭 app")


# endregion app


# region client
@pytest_asyncio.fixture
async def client(ready_app: FastAPI) -> AsyncIterator[httpx.AsyncClient]:
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=ready_app), base_url="http://test"
    ) as client:
        print("创建 client")
        yield client
    print("关闭 client")


@pytest.mark.asyncio
async def test_health(client: httpx.AsyncClient) -> None:
    print("运行测试")
    response = await client.get("/healthz")
    assert response.json() == {"ok": True}


# endregion client

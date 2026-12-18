import asyncio
import socket
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import httpx
import uvicorn
from fastapi import FastAPI, Response

from chat import ChatRequest, chat


# region factory
def create_app(
    model_base_url: str,
    *,
    stopping: asyncio.Event,
    heartbeat_seconds: float = 0.1,
    model_transport: httpx.AsyncBaseTransport | None = None,
) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        async with httpx.AsyncClient(
            base_url=model_base_url, trust_env=False, timeout=5, transport=model_transport
        ) as client:
            app.state.model_client = client
            yield

    app = FastAPI(lifespan=lifespan)

    @app.post("/v1/chat")
    async def post_chat(body: ChatRequest) -> Response:
        client: httpx.AsyncClient = app.state.model_client
        return await chat(body, client, stopping, heartbeat_seconds)

    return app


# endregion factory


# region shutdown
class ChatServer(uvicorn.Server):
    def __init__(self, app: FastAPI, stopping: asyncio.Event) -> None:
        super().__init__(
            uvicorn.Config(app, http="h11", log_level="critical", timeout_graceful_shutdown=5)
        )
        self.stopping = stopping

    async def shutdown(self, sockets: list[socket.socket] | None = None) -> None:
        self.stopping.set()
        await super().shutdown(sockets)


# endregion shutdown

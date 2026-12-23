"""任务组放在响应对象里，读模型、等停机、发心跳都往同一条 AnyIO 内存流里写。"""

import asyncio
import json
from contextlib import aclosing

import anyio
import httpx
from anyio.abc import ObjectSendStream
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import BaseModel
from starlette.types import Receive, Scope, Send

from upstream import ModelStreamError, model_text, open_model

ERROR = {"code": "upstream_error", "message": "模型响应失败"}


class ChatRequest(BaseModel):
    question: str


def encode(event: str, data: dict[str, str]) -> bytes:
    return f"event: {event}\r\ndata: {json.dumps(data)}\r\n\r\n".encode()


class ChatResponse(StreamingResponse):
    def __init__(self, upstream: httpx.Response, stopping: asyncio.Event, idle: float) -> None:
        # 容量为 0：写的一方等到读的一方取走才继续
        self.outbox, inbox = anyio.create_memory_object_stream[bytes](0)
        super().__init__(
            inbox,
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )
        self.inbox = inbox
        self.upstream, self.stopping, self.idle = upstream, stopping, idle

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        try:
            async with anyio.create_task_group() as group:
                group.start_soon(self.produce)
                await super().__call__(scope, receive, send)
                group.cancel_scope.cancel()
        finally:
            self.outbox.close()
            self.inbox.close()
            with anyio.move_on_after(5, shield=True):
                await self.upstream.aclose()

    async def produce(self) -> None:
        async with self.outbox, anyio.create_task_group() as group:
            group.start_soon(self.read_model, self.outbox, group.cancel_scope)
            group.start_soon(self.ping, self.outbox)
            await self.stopping.wait()
            group.cancel_scope.cancel()
            with anyio.move_on_after(3, shield=True):
                await self.outbox.send(encode("shutdown", {}))

    async def ping(self, outbox: ObjectSendStream[bytes]) -> None:
        while True:
            await anyio.sleep(self.idle)
            await outbox.send(b": ping\r\n\r\n")

    async def read_model(
        self, outbox: ObjectSendStream[bytes], everything: anyio.CancelScope
    ) -> None:
        try:
            async with aclosing(model_text(self.upstream)) as chunks:
                async for piece in chunks:
                    await outbox.send(encode("delta", {"text": piece}))
            await outbox.send(encode("done", {}))
        except (httpx.HTTPError, ModelStreamError):
            await outbox.send(encode("error", ERROR))
        everything.cancel()


async def chat(
    body: ChatRequest,
    client: httpx.AsyncClient,
    stopping: asyncio.Event,
    heartbeat_seconds: float,
) -> Response:
    try:
        upstream = await open_model(client, body.question)
    except httpx.HTTPError:
        return JSONResponse({"error": ERROR}, 502)
    return ChatResponse(upstream, stopping, heartbeat_seconds)

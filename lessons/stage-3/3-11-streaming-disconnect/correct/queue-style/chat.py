"""读模型和发事件拆成两个任务，中间用有界队列；SSE 文本自己拼。"""

import asyncio
import json
import logging
from collections.abc import AsyncGenerator, AsyncIterator

import anyio
import httpx
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import BaseModel
from starlette.types import Receive, Scope, Send

from upstream import ModelStreamError, model_text, open_model

logger = logging.getLogger(__name__)
FAILED = {"code": "upstream_error", "message": "模型响应失败"}


class ChatRequest(BaseModel):
    question: str


type Event = tuple[str, dict[str, str]]


async def read_model(chunks: AsyncGenerator[str, None], queue: asyncio.Queue[Event]) -> None:
    try:
        async for piece in chunks:
            await queue.put(("delta", {"text": piece}))
        await queue.put(("done", {}))
    except (httpx.HTTPError, ModelStreamError):
        logger.exception("模型流中断")
        await queue.put(("error", FAILED))


async def lines(
    upstream: httpx.Response, stopping: asyncio.Event, heartbeat_seconds: float
) -> AsyncIterator[str]:
    queue: asyncio.Queue[Event] = asyncio.Queue(maxsize=8)
    chunks = model_text(upstream)
    reader = asyncio.create_task(read_model(chunks, queue))
    try:
        name = "delta"
        while name == "delta":
            waiting = asyncio.create_task(queue.get())
            stop = asyncio.create_task(stopping.wait())
            try:
                await asyncio.wait(
                    {waiting, stop}, timeout=heartbeat_seconds, return_when="FIRST_COMPLETED"
                )
                if stop.done():
                    name, data = "shutdown", {}
                elif waiting.done():
                    name, data = waiting.result()
                else:
                    data = None
            finally:
                waiting.cancel()
                stop.cancel()
            if data is None:
                yield ": ping\n\n"
            else:
                yield f"event: {name}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"
    finally:
        reader.cancel()
        with anyio.CancelScope(shield=True):
            await asyncio.wait({reader})
            await chunks.aclose()


class ChatStream(StreamingResponse):
    media_type = "text/event-stream"

    def __init__(self, body: AsyncIterator[str], upstream: httpx.Response) -> None:
        headers = {"cache-control": "no-cache, no-transform", "x-accel-buffering": "no"}
        super().__init__(body, headers=headers)
        self.upstream = upstream

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        try:
            await super().__call__(scope, receive, send)
        finally:
            with anyio.CancelScope(shield=True):
                await self.body_iterator.aclose()  # type: ignore[union-attr]
                await self.upstream.aclose()
            logger.info("聊天流结束")


async def chat(
    body: ChatRequest,
    client: httpx.AsyncClient,
    stopping: asyncio.Event,
    heartbeat_seconds: float,
) -> Response:
    try:
        upstream = await open_model(client, body.question)
    except httpx.HTTPError:
        logger.exception("模型握手失败")
        return JSONResponse(status_code=502, content={"error": FAILED})
    return ChatStream(lines(upstream, stopping, heartbeat_seconds), upstream)

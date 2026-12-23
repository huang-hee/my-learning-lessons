# region imports
import asyncio
import json
from collections.abc import AsyncGenerator
from contextlib import aclosing

import anyio
import httpx
from fastapi.responses import JSONResponse, Response
from fastapi.sse import EventSourceResponse, format_sse_event
from pydantic import BaseModel
from starlette.types import Receive, Scope, Send

from upstream import ModelStreamError, model_text, open_model

# endregion imports


# region shared
class ChatRequest(BaseModel):
    question: str


UPSTREAM_ERROR = {"code": "upstream_error", "message": "模型响应失败"}


async def chat(
    body: ChatRequest,
    client: httpx.AsyncClient,
    stopping: asyncio.Event,
    heartbeat_seconds: float,
) -> Response:
    try:
        upstream = await open_model(client, body.question)
    except httpx.HTTPError:
        return JSONResponse({"error": UPSTREAM_ERROR}, status_code=502)
    return await reply(upstream, stopping, heartbeat_seconds)


# endregion shared


# region response
SSE_HEADERS = {"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}
HEARTBEAT = format_sse_event(comment="ping")
CLEANUP_SECONDS = 3


def sse(event: str, data: dict[str, str]) -> bytes:
    return format_sse_event(event=event, data_str=json.dumps(data))


class ManagedSSE(EventSourceResponse):
    def __init__(self, body: AsyncGenerator[bytes, None], upstream: httpx.Response) -> None:
        super().__init__(body, headers=SSE_HEADERS)
        self.events = body
        self.upstream = upstream

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        try:
            await super().__call__(scope, receive, send)
        finally:
            with anyio.move_on_after(CLEANUP_SECONDS, shield=True):
                async with aclosing(self.upstream), aclosing(self.events):
                    pass


# endregion response


# region events
async def events(
    chunks: AsyncGenerator[str, None], stopping: asyncio.Event, heartbeat_seconds: float
) -> AsyncGenerator[bytes, None]:
    next_chunk = asyncio.create_task(anext(chunks))
    shutdown = asyncio.create_task(stopping.wait())
    try:
        while True:
            ready, _ = await asyncio.wait(
                {next_chunk, shutdown},
                timeout=heartbeat_seconds,
                return_when=asyncio.FIRST_COMPLETED,
            )
            if shutdown in ready:
                yield sse("shutdown", {})
                return
            if not ready:
                yield HEARTBEAT
                continue
            piece = next_chunk.result()
            yield sse("delta", {"text": piece})
            next_chunk = asyncio.create_task(anext(chunks))
    except StopAsyncIteration:
        yield sse("done", {})
    except (httpx.HTTPError, ModelStreamError):
        yield sse("error", UPSTREAM_ERROR)
    finally:
        next_chunk.cancel()
        shutdown.cancel()
        with anyio.move_on_after(CLEANUP_SECONDS, shield=True):
            await asyncio.gather(next_chunk, shutdown, return_exceptions=True)
            await chunks.aclose()


# endregion events


# region reply
async def reply(
    upstream: httpx.Response, stopping: asyncio.Event, heartbeat_seconds: float
) -> Response:
    return ManagedSSE(events(model_text(upstream), stopping, heartbeat_seconds), upstream)


# endregion reply

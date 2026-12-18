# region imports
import asyncio
import json
from collections.abc import AsyncGenerator
from contextlib import aclosing

import httpx
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import BaseModel

from upstream import model_text, open_model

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


# region manual
SSE_HEADERS = {"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}


def sse(event: str, data: dict[str, str]) -> str:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


async def events(upstream: httpx.Response) -> AsyncGenerator[str, None]:
    async with aclosing(upstream), aclosing(model_text(upstream)) as chunks:
        async for piece in chunks:
            yield sse("delta", {"text": piece})
        yield sse("done", {})


async def reply(
    upstream: httpx.Response, stopping: asyncio.Event, heartbeat_seconds: float
) -> Response:
    return StreamingResponse(events(upstream), media_type="text/event-stream", headers=SSE_HEADERS)


# endregion manual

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


# region collect
async def collect(upstream: httpx.Response) -> AsyncGenerator[str, None]:
    async with aclosing(upstream), aclosing(model_text(upstream)) as chunks:
        text = "".join([piece async for piece in chunks])
    yield json.dumps({"text": text})


async def reply(
    upstream: httpx.Response, stopping: asyncio.Event, heartbeat_seconds: float
) -> Response:
    return StreamingResponse(collect(upstream), media_type="application/json")


# endregion collect

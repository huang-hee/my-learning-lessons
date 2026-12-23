import asyncio
from collections.abc import AsyncGenerator, Callable

import httpx
import uvicorn
from fastapi import FastAPI
from fastapi.responses import StreamingResponse

from local_http import serve

PIECES = 2048
PIECE = b"x" * 4096


# region model
class Model:
    """生成得很快的上游，一共 8 MB。taken 记下被取走多少片。"""

    def __init__(self) -> None:
        self.taken = 0

    async def pieces(self) -> AsyncGenerator[bytes, None]:
        for _ in range(PIECES):
            self.taken += 1
            yield PIECE
            await asyncio.sleep(0)


# endregion model


# region direct
async def direct(model: Model) -> AsyncGenerator[bytes, None]:
    async for piece in model.pieces():
        yield piece


# endregion direct


# region queued
async def queued(model: Model, maxsize: int) -> AsyncGenerator[bytes, None]:
    queue: asyncio.Queue[bytes | None] = asyncio.Queue(maxsize)

    async def pump() -> None:
        async for piece in model.pieces():
            await queue.put(piece)
        await queue.put(None)

    pumping = asyncio.create_task(pump())
    try:
        while (piece := await queue.get()) is not None:
            yield piece
    finally:
        pumping.cancel()
        await asyncio.gather(pumping, return_exceptions=True)


# endregion queued


async def settled(model: Model) -> None:
    """等到上游连续一段时间没有再被取走新的一片。"""
    before = -1
    while before != model.taken:
        before = model.taken
        await asyncio.sleep(0.2)


async def measure(label: str, stream: Callable[[Model], AsyncGenerator[bytes, None]]) -> None:
    model = Model()
    app = FastAPI()

    @app.get("/")
    async def read() -> StreamingResponse:
        return StreamingResponse(stream(model), media_type="application/octet-stream")

    server = uvicorn.Server(uvicorn.Config(app, http="h11", log_level="critical"))
    async with (
        serve(server) as url,
        httpx.AsyncClient(base_url=url, trust_env=False, timeout=5) as client,
        client.stream("GET", "/") as response,
    ):
        await settled(model)
        taken = model.taken * len(PIECE) / 1_000_000
        rest = sum([len(chunk) async for chunk in response.aiter_bytes()])
        print(f"{label}：停住时上游被取走 {taken:.1f} MB，继续读，一共收到 {rest / 1e6:.1f} MB")


async def main() -> None:
    await measure("直接 async for", direct)
    await measure("Queue()", lambda model: queued(model, 0))
    await measure("Queue(maxsize=16)", lambda model: queued(model, 16))


if __name__ == "__main__":
    asyncio.run(main())

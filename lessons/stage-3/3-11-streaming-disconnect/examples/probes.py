import asyncio
from collections.abc import AsyncGenerator, AsyncIterator
from contextlib import aclosing

import httpx
import uvicorn
from fastapi import FastAPI
from fastapi.responses import StreamingResponse
from fastapi.sse import EventSourceResponse, ServerSentEvent
from lesson_kit import await_within
from starlette.middleware.gzip import GZipMiddleware
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from local_http import first_event, frames, serve


# region close
async def words() -> AsyncGenerator[str, None]:
    try:
        yield "第一片"
        yield "第二片"
    finally:
        print("执行 finally")


async def close_early() -> None:
    async with aclosing(words()) as source:
        async for word in source:
            print(word)
            break
        print("已跳出循环")
    print("已离开 aclosing")


# endregion close


# region timeout
async def wrong_deadline() -> AsyncGenerator[str, None]:
    async with asyncio.timeout(0):
        yield "第一片"


async def resume_later() -> None:
    async with aclosing(wrong_deadline()) as source:
        print(await anext(source))
        try:
            await asyncio.sleep(0)
        except asyncio.CancelledError:
            print("超时取消落到了调用方")


# endregion timeout


# region taskgroup
async def child_fails(release: asyncio.Event) -> None:
    await release.wait()
    raise ValueError("读取失败")


async def wrong_group(release: asyncio.Event) -> AsyncGenerator[str, None]:
    async with asyncio.TaskGroup() as tasks:
        tasks.create_task(child_fails(release))
        yield "第一片"


async def group_outlives_yield() -> None:
    release = asyncio.Event()
    async with aclosing(wrong_group(release)) as source:
        print(await anext(source))
        release.set()
        try:
            await asyncio.Event().wait()
        except asyncio.CancelledError:
            print("子任务失败，调用方收到取消")
        try:
            await anext(source)
        except ExceptionGroup:
            print("重新进入生成器，任务组报告失败")


# endregion taskgroup


# region declaration
async def native() -> None:
    app = FastAPI()
    closed = asyncio.Event()

    @app.get("/native", response_class=EventSourceResponse)
    async def native_events() -> AsyncGenerator[ServerSentEvent, None]:
        try:
            yield ServerSentEvent(event="delta", data={"text": "你好"})
            await asyncio.Event().wait()
        finally:
            closed.set()

    server = uvicorn.Server(uvicorn.Config(app, http="h11", log_level="critical"))
    async with (
        serve(server) as url,
        httpx.AsyncClient(base_url=url, trust_env=False, timeout=2) as client,
    ):
        async with (
            client.stream("GET", "/native") as response,
            aclosing(frames(response)) as messages,
        ):
            print("自动编码", await first_event(messages, "delta"))
        await await_within(closed.wait(), seconds=1, note="等待原生 SSE 生成器关闭")
        print("自动编码路由断开后已清理")


# endregion declaration


# region buffered
class BufferBody:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        chunks: list[bytes] = []

        async def send_buffered(message: Message) -> None:
            if message["type"] != "http.response.body":
                await send(message)
                return
            chunks.append(message.get("body", b""))
            if not message.get("more_body", False):
                await send({"type": "http.response.body", "body": b"".join(chunks)})

        await self.app(scope, receive, send_buffered)


# endregion buffered


def probe_app(media_type: str, middleware: str, release: asyncio.Event) -> FastAPI:
    app = FastAPI()
    if middleware == "gzip":
        app.add_middleware(GZipMiddleware, minimum_size=1)
    elif middleware == "buffer":
        app.add_middleware(BufferBody)

    @app.get("/")
    async def stream() -> StreamingResponse:
        async def parts() -> AsyncGenerator[bytes, None]:
            yield b"event: delta\ndata: {}\n\n"
            await release.wait()
            yield b"event: done\ndata: {}\n\n"

        return StreamingResponse(parts(), media_type=media_type)

    return app


async def probe_bytes(label: str, media_type: str, middleware: str) -> None:
    release = asyncio.Event()
    app = probe_app(media_type, middleware, release)
    server = uvicorn.Server(uvicorn.Config(app, http="h11", log_level="critical"))
    async with (
        serve(server) as url,
        httpx.AsyncClient(base_url=url, timeout=2, trust_env=False) as client,
        client.stream("GET", "/", headers={"Accept-Encoding": "gzip"}) as response,
    ):
        head = asyncio.create_task(read_first(response.aiter_bytes()))
        try:
            ready, _ = await asyncio.wait({head}, timeout=0.25)
            encoding = response.headers.get("content-encoding", "无")
            print(f"{label}（压缩：{encoding}）· 放行尾片前收到正文：{'是' if ready else '否'}")
        finally:
            release.set()
            await await_within(head, seconds=2, note="等待中间件发出正文")


async def read_first(payload: AsyncIterator[bytes]) -> bytes:
    return await anext(payload)


async def main() -> None:
    print("① 提前退出 async for")
    await close_early()
    print("\n② 把 timeout 留在 yield 外层")
    await resume_later()
    await group_outlives_yield()
    print("\n③ FastAPI 声明式 SSE")
    await native()
    print("\n④ 中间件什么时候交付第一片")
    await probe_bytes("直接返回 SSE", "text/event-stream", "")
    await probe_bytes("启用 GZipMiddleware，返回 SSE", "text/event-stream", "gzip")
    await probe_bytes("启用 GZipMiddleware，返回二进制流", "application/octet-stream", "gzip")
    await probe_bytes("中间件收齐正文，返回 SSE", "text/event-stream", "buffer")


if __name__ == "__main__":
    asyncio.run(main())

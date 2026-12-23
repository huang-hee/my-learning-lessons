import asyncio
from collections.abc import AsyncGenerator
from contextlib import aclosing
from typing import cast

import anyio
import httpx
from fastapi.responses import StreamingResponse
from lesson_kit import start_mock_llm
from starlette.types import Message, Receive, Scope, Send

from local_http import count_active


# region generator
async def body(chunks: AsyncGenerator[str, None], shield: bool) -> AsyncGenerator[str, None]:
    reading = asyncio.create_task(anext(chunks))
    try:
        while True:
            await asyncio.wait({reading})
            yield reading.result()
            reading = asyncio.create_task(anext(chunks))
    finally:
        reading.cancel()
        with anyio.CancelScope(shield=shield):
            await asyncio.gather(reading, return_exceptions=True)
            await chunks.aclose()


# endregion generator


# region response
class Reply(StreamingResponse):
    def __init__(self, upstream: httpx.Response, *, inner: bool, outer: bool) -> None:
        chunks = cast(AsyncGenerator[str, None], upstream.aiter_text())
        self.pieces = body(chunks, shield=inner)
        super().__init__(self.pieces, media_type="text/event-stream")
        self.upstream, self.outer, self.saved = upstream, outer, False

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        try:
            await super().__call__(scope, receive, send)
        finally:
            with anyio.CancelScope(shield=self.outer):
                async with aclosing(self.upstream), aclosing(self.pieces):
                    pass
                await self.save_progress()

    async def save_progress(self) -> None:
        await asyncio.sleep(0.05)  # 代替一次数据库写入
        self.saved = True


# endregion response


async def try_once(client: httpx.AsyncClient, mock_url: str, by: str, *shields: bool) -> str:
    """读到第一片以后取消，返回两处清理各做完没有。"""
    inner, outer = shields
    marker = f"{by}-{shields} [[scenario:slow]]"
    question = {"model": "mock", "stream": True, "messages": [{"role": "user", "content": marker}]}
    request = client.build_request("POST", "chat/completions", json=question)
    reply = Reply(await client.send(request, stream=True), inner=inner, outer=outer)
    first_sent = asyncio.Event()

    async def receive() -> Message:
        await (first_sent if by == "断开" else asyncio.Event()).wait()
        return {"type": "http.disconnect"}

    async def send(message: Message) -> None:
        if message.get("body"):
            first_sent.set()

    async def limit(whole_request: anyio.CancelScope) -> None:
        await first_sent.wait()
        whole_request.cancel()

    scope = {"type": "http", "asgi": {"version": "3.0", "spec_version": "2.3"}}
    with anyio.CancelScope() as whole_request:
        # 总时限到了，取消的是包在响应外面的作用域。这里用第一片代替计时器
        timer = asyncio.create_task(limit(whole_request)) if by == "总时限" else None
        await reply(scope, receive, send)
    if timer:
        await timer
    await asyncio.sleep(0.3)
    connected = await count_active(client, mock_url, marker)
    return f"上游{'还连着' if connected else '已关闭'}，进度{'已保存' if reply.saved else '没存上'}"


async def main() -> None:
    with start_mock_llm() as model:
        async with httpx.AsyncClient(base_url=model.base_url, trust_env=False, timeout=5) as client:
            for by, title in (("断开", "客户端断开"), ("总时限", "外层中间件的总时限到了")):
                print(title)
                print("  两层都屏蔽：", await try_once(client, model.url, by, True, True))
                print("  去掉生成器里的：", await try_once(client, model.url, by, False, True))
                print("  去掉响应对象里的：", await try_once(client, model.url, by, True, False))


if __name__ == "__main__":
    asyncio.run(main())

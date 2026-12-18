"""示例与判题共用的本地 HTTP 客户端与临时服务入口。"""

import asyncio
import json
import socket
from collections.abc import AsyncGenerator, AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass

import httpx
import uvicorn
from lesson_kit import await_within


@dataclass(frozen=True)
class Frame:
    event: str
    data: object = None


@asynccontextmanager
async def serve(server: uvicorn.Server) -> AsyncIterator[str]:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        task = asyncio.create_task(server.serve(sockets=[sock]))
        try:
            await await_within(wait_started(server, task), seconds=3, note="等待本地 HTTP 服务就绪")
            yield f"http://127.0.0.1:{port}"
        finally:
            server.should_exit = True
            await await_within(task, seconds=7, note="等待本地 HTTP 服务关闭")


async def wait_started(server: uvicorn.Server, task: asyncio.Task[None]) -> None:
    while not server.started:
        if task.done():
            task.result()
            raise RuntimeError("本地 HTTP 服务未启动")
        await asyncio.sleep(0.01)


async def sse_lines(response: httpx.Response) -> AsyncGenerator[str, None]:
    pending = ""
    after_cr = False
    async for chunk in response.aiter_text():
        if after_cr:
            chunk = chunk.removeprefix("\n")
        after_cr = chunk.endswith("\r")
        # 只把 CRLF、CR、LF 当作行结束，保留 JSON 中的 Unicode 字符。
        complete = (pending + chunk).replace("\r\n", "\n").replace("\r", "\n").split("\n")
        *ready, pending = complete
        for line in ready:
            yield line


async def frames(response: httpx.Response) -> AsyncIterator[Frame]:
    content_type = response.headers.get("content-type", "").split(";", 1)[0]
    if content_type.strip().lower() != "text/event-stream":
        return
    event = "message"
    data: list[str] = []
    async for line in sse_lines(response):
        if line.startswith(":"):
            yield Frame("comment", line[1:].strip())
        elif line.startswith("event:"):
            event = line.removeprefix("event:").lstrip()
        elif line.startswith("data:"):
            data.append(line.removeprefix("data:").lstrip())
        elif line == "":
            if data:
                yield Frame(event, json.loads("\n".join(data)))
            event = "message"
            data.clear()


async def first_event(response: httpx.Response, event: str) -> Frame | None:
    async for frame in frames(response):
        if frame.event == event:
            return frame
    return None


async def count_active(client: httpx.AsyncClient, mock_url: str, marker: str) -> int:
    response = await client.get(f"{mock_url}/_mock/active", params={"contains": marker})
    response.raise_for_status()
    return int(response.json()["active"])


async def wait_inactive(client: httpx.AsyncClient, mock_url: str, marker: str) -> None:
    while await count_active(client, mock_url, marker):
        await asyncio.sleep(0.02)

"""示例与判题共用的本地 HTTP 客户端与临时服务入口。"""

import asyncio
import json
import socket
from collections.abc import AsyncGenerator, AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass

import httpx
import uvicorn
from lesson_kit import await_within, environment_problem


@dataclass(frozen=True)
class Frame:
    event: str
    data: object = None


@asynccontextmanager
async def serve(server: uvicorn.Server) -> AsyncIterator[str]:
    """在 127.0.0.1 的空闲端口上启动服务。"""
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        task = asyncio.create_task(server.serve(sockets=[sock]))
        try:
            await await_within(
                wait_started(server, task), seconds=15, note="等待本地 HTTP 服务就绪"
            )
            await confirm_own(server, port)
            yield f"http://127.0.0.1:{port}"
        finally:
            server.should_exit = True
            await await_within(task, seconds=15, note="等待本地 HTTP 服务关闭")


async def confirm_own(server: uvicorn.Server, port: int) -> None:
    """连一次，确认接受连接的是刚启动的服务，不是占着同一端口的别的程序。"""
    _, writer = await asyncio.open_connection("127.0.0.1", port)
    mine = writer.get_extra_info("sockname")[:2]
    try:
        async with asyncio.timeout(15):
            while not any(
                getattr(connection, "client", None) == mine
                for connection in server.server_state.connections
            ):
                await asyncio.sleep(0.01)
    except TimeoutError:
        environment_problem(
            f"连上了 127.0.0.1:{port}，接受连接的却不是刚启动的服务，这个端口被别的程序占用了"
        )
    finally:
        writer.close()
        await writer.wait_closed()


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


def parse(text: str) -> object:
    try:
        return json.loads(text)
    except ValueError:
        return f"不是合法的 JSON：{text}"


async def frames(response: httpx.Response) -> AsyncGenerator[Frame, None]:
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
                yield Frame(event, parse("\n".join(data)))
            event = "message"
            data.clear()


async def first_event(messages: AsyncIterator[Frame], event: str) -> Frame | None:
    """读到第一条指定的事件就返回。

    messages 由调用方用 aclosing 拿着：生成器一旦没人引用就会被回收，HTTPX 随之关掉连接，
    服务端看到的就是客户端断开。
    """
    async for frame in messages:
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

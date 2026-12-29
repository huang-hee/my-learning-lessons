"""把 HTTP 版服务开在本机的一个空闲端口上，用完就停。"""

import asyncio
import socket
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager

import uvicorn
from starlette.applications import Starlette


@asynccontextmanager
async def serve(build: Callable[[str], Starlette]) -> AsyncIterator[str]:
    """build 收到服务的地址，返回应用。端口先占住再启动，不会被别的程序抢走。"""
    with socket.create_server(("127.0.0.1", 0)) as listener:
        url = f"http://127.0.0.1:{listener.getsockname()[1]}/mcp"
        server = uvicorn.Server(uvicorn.Config(build(url), log_level="warning"))
        running = asyncio.create_task(server.serve(sockets=[listener]))
        try:
            while not server.started:
                if running.done():
                    await running
                    raise RuntimeError("HTTP 服务没有启动起来")
                await asyncio.sleep(0.02)
            yield url
        finally:
            server.should_exit = True
            await running

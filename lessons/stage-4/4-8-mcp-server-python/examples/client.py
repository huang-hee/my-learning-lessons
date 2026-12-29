"""连接服务的两种方式：启动本机子进程，或者带着令牌访问 HTTP 地址。"""

import sys
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import TextIO

import httpx2
from mcp import Client, StdioServerParameters
from mcp.client.stdio import stdio_client
from mcp.client.streamable_http import streamable_http_client


# region stdio
@asynccontextmanager
async def connect(
    server_dir: Path, db_path: Path, owner: str, *, errlog: TextIO = sys.stderr
) -> AsyncIterator[Client]:
    launch = StdioServerParameters(
        command=sys.executable,
        args=["reports_server.py", "--db", str(db_path.resolve()), "--owner", owner],
        cwd=server_dir,
    )
    async with Client(stdio_client(launch, errlog=errlog), read_timeout_seconds=5) as client:
        yield client


# endregion stdio


# region http
@asynccontextmanager
async def connect_http(
    url: str, token: str, *, transport: httpx2.AsyncBaseTransport | None = None
) -> AsyncIterator[Client]:
    headers = {"Authorization": f"Bearer {token}"}
    async with (
        httpx2.AsyncClient(headers=headers, trust_env=False, transport=transport) as http,
        Client(streamable_http_client(url, http_client=http), read_timeout_seconds=5) as client,
    ):
        yield client


# endregion http

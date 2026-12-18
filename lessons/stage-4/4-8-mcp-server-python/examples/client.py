import sys
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import timedelta
from pathlib import Path
from typing import TextIO

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client
from mcp.types import InitializeResult


# region connect
@asynccontextmanager
async def connect(
    server_dir: Path, db_path: Path, owner: str, *, errlog: TextIO = sys.stderr
) -> AsyncIterator[tuple[ClientSession, InitializeResult]]:
    launch = StdioServerParameters(
        command=sys.executable,
        args=["reports_server.py", "--db", str(db_path.resolve()), "--owner", owner],
        cwd=server_dir,
    )
    async with (
        stdio_client(launch, errlog=errlog) as (incoming, outgoing),
        ClientSession(incoming, outgoing, read_timeout_seconds=timedelta(seconds=3)) as session,
    ):
        initialized = await session.initialize()
        yield session, initialized


# endregion connect

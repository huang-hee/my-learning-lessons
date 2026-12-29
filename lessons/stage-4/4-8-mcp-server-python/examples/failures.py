"""工具里抛出不同的异常，客户端分别看到什么。"""

import asyncio
import sqlite3

from mcp import Client
from mcp.server import MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp.types import TextContent

# region failures
server = MCPServer("失败的样子", log_level="CRITICAL")


@server.tool()
def not_found() -> str:
    raise ToolError("未找到报销单")


@server.tool()
def crashed() -> str:
    raise sqlite3.OperationalError("unable to open /data/finance/reports.sqlite")


@server.tool()
def leaked() -> str:
    try:
        raise sqlite3.OperationalError("unable to open /data/finance/reports.sqlite")
    except sqlite3.Error as error:
        raise ToolError(str(error)) from error


async def main() -> None:
    async with Client(server) as client:
        for name in ("not_found", "crashed", "leaked", "no_such_tool"):
            result = await client.call_tool(name, {})
            block = result.content[0]
            assert isinstance(block, TextContent)
            print(f"{name}：is_error={result.is_error}，{block.text}")


# endregion failures


if __name__ == "__main__":
    asyncio.run(main())

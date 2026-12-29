"""三个慢查询一起来：同步函数、异步函数里直接等、异步函数交给线程。"""

import asyncio
import time

from mcp import Client
from mcp.server import MCPServer

# region blocking
server = MCPServer("慢查询", log_level="CRITICAL")


def slow_query() -> str:
    time.sleep(0.3)
    return "查完了"


@server.tool()
def plain() -> str:
    return slow_query()


@server.tool()
async def blocks_everyone() -> str:
    return slow_query()


@server.tool()
async def in_thread() -> str:
    return await asyncio.to_thread(slow_query)


async def main() -> None:
    async with Client(server) as client:
        for name in ("plain", "blocks_everyone", "in_thread"):
            started = time.perf_counter()
            await asyncio.gather(*(client.call_tool(name, {}) for _ in range(3)))
            print(f"{name}：三个一起调用，共 {time.perf_counter() - started:.1f} 秒")


# endregion blocking


if __name__ == "__main__":
    asyncio.run(main())

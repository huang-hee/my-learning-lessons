"""parse 抛出异常时：它不是请求失败，不会变成 Failed，TaskGroup 会取消同一组里的其他请求。

在课程目录 lessons/stage-3/3-9-asyncio 下运行：uv run python -m examples.parse_error
"""

import asyncio
import time

import httpx

from lesson_support import LocalServer
from solution.fetcher import fetch_all


# region parse
def parse(body: bytes) -> str:
    text = body.decode()
    if "n=1" in text:
        raise ValueError(f"解析失败：{text}")
    return text


# endregion parse


async def main() -> None:
    with LocalServer() as server:
        # region call
        urls = [
            server.url("/delay/100?n=1"),
            server.url("/delay/500?n=2"),
            server.url("/delay/500?n=3"),
        ]
        started = time.perf_counter()
        async with httpx.AsyncClient(trust_env=False, timeout=30) as client:
            try:
                await fetch_all(client, urls, parse, limit=3, timeout=5)
            except* ValueError as group:
                print(f"fetch_all 抛出 ExceptionGroup：{group.exceptions}")
        print(f"用时 {time.perf_counter() - started:.2f} 秒")
        await server.wait_until(lambda: len(server.disconnected) == 2, timeout=1)
        print(f"被中途断开的请求：{sorted(server.disconnected)}")
        # endregion call


if __name__ == "__main__":
    asyncio.run(main())

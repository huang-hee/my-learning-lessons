"""两种超时的区别：httpx 的 timeout 管每一步，asyncio.timeout 管整件事。

本地服务器的 /drip/3000 马上返回响应头，然后每 50 毫秒发 1 个字节，持续 3 秒。
每一次读取都很快，整个请求却要 3 秒。

在课程目录 lessons/stage-3/3-9-asyncio 下运行：uv run python -m examples.timeout_layers
"""

import asyncio
import time

import httpx

from lesson_support import LocalServer


# region httpx-timeout
async def httpx_timeout_only(url: str) -> str:
    # 连接、写入、每一次读取、等连接池，各自不超过 0.5 秒
    async with httpx.AsyncClient(trust_env=False, timeout=0.5) as client:
        response = await client.get(url)
        return f"拿到 {len(response.content)} 字节"


# endregion httpx-timeout


# region asyncio-timeout
async def asyncio_timeout(url: str) -> str:
    async with httpx.AsyncClient(trust_env=False, timeout=30) as client:
        try:
            async with asyncio.timeout(0.5):  # 整个请求加起来不超过 0.5 秒
                response = await client.get(url)
        except TimeoutError:
            return "TimeoutError：整个请求超过 0.5 秒"
        return f"拿到 {len(response.content)} 字节"


# endregion asyncio-timeout


async def main() -> None:
    with LocalServer() as server:
        url = server.url("/drip/3000")
        for name, fetch in [
            ("httpx timeout=0.5", httpx_timeout_only),
            ("asyncio.timeout(0.5)", asyncio_timeout),
        ]:
            started = time.perf_counter()
            outcome = await fetch(url)
            print(f"{name}：{outcome}，用时 {time.perf_counter() - started:.2f} 秒")


if __name__ == "__main__":
    asyncio.run(main())

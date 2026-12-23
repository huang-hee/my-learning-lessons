"""拿不到可用响应的几种情况，httpx 分别抛出什么。

在课程目录 lessons/stage-3/3-9-asyncio 下运行：
    uv run python -m examples.bad_response
"""

import asyncio

import httpx

from lesson_support import LocalServer


# region probe
async def probe(client: httpx.AsyncClient, server: LocalServer) -> None:
    for title, url in (
        ("服务端直接断开", server.url("/close")),
        ("响应体说是 gzip，却解不开", server.url("/bad-gzip")),
        ("方括号没有写完", "http://[::1"),
        ("域名里的编码写错", "http://xn--/"),
        ("端口超出范围", "http://127.0.0.1:99999/"),
    ):
        try:
            await client.get(url)
        except Exception as error:
            known = isinstance(error, httpx.RequestError)
            print(f"{title}：{type(error).__name__}，属于 httpx.RequestError：{known}")


# endregion probe


async def main() -> None:
    with LocalServer() as server:
        async with httpx.AsyncClient(trust_env=False) as client:
            await probe(client, server)


if __name__ == "__main__":
    asyncio.run(main())

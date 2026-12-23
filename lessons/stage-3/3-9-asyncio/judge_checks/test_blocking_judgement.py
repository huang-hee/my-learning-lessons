"""判题自检：响应立即就绪时，直接调用 parse 仍应失败。"""

import runpy
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest

LESSON_DIR = Path(__file__).resolve().parent.parent


async def test_ready_responses() -> None:
    # 让三个请求都不必等待网络。按固定间隔采样的心跳此时可能一次都来不及运行。
    def respond(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=request.url.raw_path)

    check = runpy.run_path(str(LESSON_DIR / "tests/test_fetcher.py"))["check_loop_responsive"]
    step = runpy.run_path(str(LESSON_DIR / "examples/steps/step2/fetcher.py"))
    solution = runpy.run_path(str(LESSON_DIR / "solution/fetcher.py"))
    async with httpx.AsyncClient(transport=httpx.MockTransport(respond), trust_env=False) as client:
        # 请求由 MockTransport 直接处理，只需拼出 URL，无需创建服务器和事件循环。
        server = SimpleNamespace(url=lambda path: f"http://127.0.0.1{path}")
        with pytest.raises(AssertionError, match="parse 直接在事件循环线程里执行"):
            await check(SimpleNamespace(fetch_all=step["fetch_all"]), server, client)
        await check(SimpleNamespace(fetch_all=solution["fetch_all"]), server, client)

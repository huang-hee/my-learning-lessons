"""判题测试的公共夹具。

记录要求、按 LESSON_TARGET 找被测代码、把异常写成三段式说明，都由 lesson-kit 的判题插件负责。
"""

from collections.abc import AsyncIterator, Iterator
from types import ModuleType

import httpx
import pytest
from lesson_kit import import_target

from lesson_support import LocalServer


@pytest.fixture(scope="session")
def fetcher() -> ModuleType:
    return import_target("fetcher")


@pytest.fixture
def server() -> Iterator[LocalServer]:
    with LocalServer() as local_server:
        yield local_server


@pytest.fixture
async def client() -> AsyncIterator[httpx.AsyncClient]:
    # trust_env=False：只访问本地测试服务器，不走系统代理
    # timeout 设得很宽：判题检查的是 fetch_all 自己的超时
    async with httpx.AsyncClient(trust_env=False, timeout=30) as http_client:
        yield http_client

"""判题测试的公共夹具。

被测代码目录由 pnpm lesson test 通过环境变量 LESSON_TARGET 传入；直接运行 pytest 时测参考答案。
"""

import importlib
import os
import sys
from collections.abc import AsyncIterator, Iterator
from pathlib import Path
from types import ModuleType

import httpx
import pytest

from lesson_support import LocalServer

LESSON_DIR = Path(__file__).resolve().parent.parent
TARGET = Path(os.environ.get("LESSON_TARGET") or LESSON_DIR / "solution").resolve()


def pytest_collection_modifyitems(items: list[pytest.Item]) -> None:
    """把测试函数 docstring 的第一行记成「要求」，判题输出用它作为用例名。

    pytest 的用例名必须是合法的函数名，写不下带标点的中文要求，所以要求写在 docstring 里。
    """
    for item in items:
        function = getattr(item, "function", None)
        doc = (getattr(function, "__doc__", None) or "").strip()
        if doc:
            item.user_properties.append(("requirement", doc.splitlines()[0]))


@pytest.fixture(scope="session")
def fetcher() -> ModuleType:
    sys.path.insert(0, str(TARGET))
    try:
        return importlib.import_module("fetcher")
    finally:
        sys.path.remove(str(TARGET))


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

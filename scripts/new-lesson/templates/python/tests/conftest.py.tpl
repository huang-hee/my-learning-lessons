"""判题测试的公共夹具。

被测代码目录由 pnpm lesson test 通过环境变量 LESSON_TARGET 传入；直接运行 pytest 时测参考答案。
"""

import importlib
import os
import sys
from pathlib import Path
from types import ModuleType

import pytest

LESSON_DIR = Path(__file__).resolve().parent.parent
TARGET = Path(os.environ.get("LESSON_TARGET") or LESSON_DIR / "solution").resolve()


def pytest_collection_modifyitems(items: list[pytest.Item]) -> None:
    """把测试函数 docstring 的第一行记成「要求」，判题输出用它作为用例名。"""
    for item in items:
        function = getattr(item, "function", None)
        doc = (getattr(function, "__doc__", None) or "").strip()
        if doc:
            item.user_properties.append(("requirement", doc.splitlines()[0]))


@pytest.fixture(scope="session")
def greeting() -> ModuleType:
    sys.path.insert(0, str(TARGET))
    try:
        return importlib.import_module("greeting")
    finally:
        sys.path.remove(str(TARGET))

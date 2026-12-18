"""按学习者当前目录导入被测模块，供用例声明自己的模型。"""

import sys
from collections.abc import Iterator
from types import ModuleType

import pytest
from lesson_kit import import_target


@pytest.fixture
def validation() -> Iterator[ModuleType]:
    try:
        yield import_target("validation")
    finally:
        # 即使学习者误改了基类字段表，也只影响当前用例。
        sys.modules.pop("validation", None)

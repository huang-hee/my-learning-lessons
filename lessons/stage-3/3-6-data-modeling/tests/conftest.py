"""判题测试的公共夹具。

记录要求、按 LESSON_TARGET 找被测代码、把异常写成三段式说明，都由 lesson-kit 的判题插件负责。
"""

from types import ModuleType

import pytest
from lesson_kit import import_target


@pytest.fixture(scope="session")
def tool_models() -> ModuleType:
    return import_target("tool_models")


@pytest.fixture(scope="session")
def chat_models() -> ModuleType:
    return import_target("chat_models")


@pytest.fixture(scope="session")
def records() -> ModuleType:
    return import_target("records")

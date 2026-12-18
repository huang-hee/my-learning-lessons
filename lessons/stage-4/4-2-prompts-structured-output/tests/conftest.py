"""判题测试的公共夹具。

记录要求、按 LESSON_TARGET 找被测代码、把异常写成三段式说明，都由 lesson-kit 的判题插件负责。
"""

from types import ModuleType

import pytest
from lesson_kit import import_target


@pytest.fixture(scope="session")
def ticket_router() -> ModuleType:
    return import_target("ticket_router")

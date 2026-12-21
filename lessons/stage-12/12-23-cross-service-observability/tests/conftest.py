"""按 LESSON_TARGET 加载验收报告模块。"""

from types import ModuleType

import pytest
from lesson_kit import import_target


@pytest.fixture(scope="session")
def report() -> ModuleType:
    return import_target("report")

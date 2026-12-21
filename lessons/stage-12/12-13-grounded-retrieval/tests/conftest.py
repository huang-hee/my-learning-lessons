"""按 LESSON_TARGET 导入被测模块和课程资料。"""

from types import ModuleType

import pytest
from lesson_kit import import_target


@pytest.fixture(scope="session")
def search() -> ModuleType:
    return import_target("grounded_search")


@pytest.fixture(scope="session")
def samples() -> ModuleType:
    return import_target("grounded_fixture")

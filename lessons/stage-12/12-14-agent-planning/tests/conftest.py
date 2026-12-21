"""按 LESSON_TARGET 导入当前的练习文件。"""

from types import ModuleType

import pytest
from lesson_kit import import_target


@pytest.fixture(scope="session")
def planning() -> ModuleType:
    return import_target("planning")

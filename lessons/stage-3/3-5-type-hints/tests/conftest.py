"""按 LESSON_TARGET 导入当前练习版本。"""

from types import ModuleType

import pytest
from lesson_kit import import_target


@pytest.fixture(scope="session")
def registry_module() -> ModuleType:
    return import_target("registry")

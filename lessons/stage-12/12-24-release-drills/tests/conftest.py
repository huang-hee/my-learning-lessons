"""按本次判题的目标目录加载发布门禁。"""

from types import ModuleType

import pytest
from lesson_kit import import_target


@pytest.fixture(scope="session")
def gate() -> ModuleType:
    return import_target("release_gate")

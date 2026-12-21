"""按 LESSON_TARGET 加载本次判题的评测模块。"""

from types import ModuleType

import pytest
from lesson_kit import import_target


@pytest.fixture(scope="session")
def evaluation() -> ModuleType:
    return import_target("evaluation")

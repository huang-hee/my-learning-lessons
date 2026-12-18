"""通过 lesson-kit 夹具导入学习者的加载器。"""

from types import ModuleType

import pytest
from lesson_kit import import_target


@pytest.fixture(scope="session")
def loader() -> ModuleType:
    return import_target("skill_loader")

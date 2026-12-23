"""从本次判题指定的目录导入学习者的模块。"""

from types import ModuleType

import pytest
from lesson_kit import import_target


@pytest.fixture(scope="session")
def workflow() -> ModuleType:
    return import_target("workflow")


@pytest.fixture(scope="session")
def engine() -> ModuleType:
    return import_target("engine")


@pytest.fixture(scope="session")
def graph(engine: ModuleType) -> ModuleType:
    return import_target("graph")

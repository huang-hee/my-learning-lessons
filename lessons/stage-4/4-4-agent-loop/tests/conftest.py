"""从本次判题指定的目录导入 Agent。"""

from types import ModuleType

import pytest
from lesson_kit import import_target


@pytest.fixture(scope="session")
def agent() -> ModuleType:
    return import_target("agent")


@pytest.fixture(scope="session")
def chat() -> ModuleType:
    return import_target("chat")

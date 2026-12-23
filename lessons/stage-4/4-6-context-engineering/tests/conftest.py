"""从本次判题指定的目录导入压缩函数和给定的几个模块。"""

from types import ModuleType

import pytest
from lesson_kit import import_target


@pytest.fixture(scope="session")
def compact() -> ModuleType:
    return import_target("compact")


@pytest.fixture(scope="session")
def context(compact: ModuleType) -> ModuleType:
    return import_target("context")


@pytest.fixture(scope="session")
def chat(compact: ModuleType) -> ModuleType:
    return import_target("chat")


@pytest.fixture
def store(compact: ModuleType) -> object:
    return import_target("store").Store()

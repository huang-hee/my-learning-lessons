from collections.abc import Callable
from types import ModuleType

import pytest
from lesson_kit import import_target


@pytest.fixture(scope="session")
def retrieval() -> ModuleType:
    return import_target("retrieval")


@pytest.fixture(scope="session")
def policy_types() -> tuple[Callable[..., object], Callable[..., object]]:
    # 与被测检索模块共用练习目录中的类型，样本在各测试中独立构造。
    policies = import_target("policies")
    return policies.Chunk, policies.Query

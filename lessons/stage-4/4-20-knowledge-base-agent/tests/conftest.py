"""判题按学习者或参考答案目录导入模块。"""

from types import ModuleType

import pytest
from lesson_kit import import_target


@pytest.fixture(scope="session")
def docs() -> ModuleType:
    return import_target("policy_docs")


@pytest.fixture(scope="session")
def storage() -> ModuleType:
    return import_target("policy_store")


@pytest.fixture(scope="session")
def retrieval() -> ModuleType:
    return import_target("policy_retrieval")


@pytest.fixture(scope="session")
def answers() -> ModuleType:
    return import_target("policy_answer")


@pytest.fixture(scope="session")
def api() -> ModuleType:
    return import_target("knowledge_server")


@pytest.fixture(scope="session")
def evaluation() -> ModuleType:
    return import_target("evaluation")

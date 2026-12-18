"""按 LESSON_TARGET 加载学习者的实现。"""

import os
from dataclasses import dataclass
from types import ModuleType

import pytest
from lesson_kit import import_target


@dataclass(frozen=True)
class Target:
    support: ModuleType
    manual: ModuleType
    workflow: ModuleType


@pytest.fixture(scope="session")
def target() -> Target:
    return Target(import_target("support"), import_target("manual"), import_target("workflow"))


@pytest.fixture(scope="session", autouse=True)
def disable_legacy_tracing() -> None:
    # 支持从设置过 LangChain 旧版开关的终端启动判题。
    os.environ.pop("LANGCHAIN_TRACING", None)
    os.environ.pop("LANGCHAIN_HANDLER", None)

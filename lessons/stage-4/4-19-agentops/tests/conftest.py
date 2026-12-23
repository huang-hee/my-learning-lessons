"""从本次判题指定的目录导入四个要写的模块，和给定的几个模块。"""

from collections.abc import Callable
from types import ModuleType
from typing import Any

import pytest
from fakes import Clock, run_virtual
from lesson_kit import import_target


@pytest.fixture(scope="session")
def tracing() -> ModuleType:
    return import_target("tracing")


@pytest.fixture(scope="session")
def agent(tracing: ModuleType) -> ModuleType:
    return import_target("agent")


@pytest.fixture(scope="session")
def chat(agent: ModuleType) -> ModuleType:
    return import_target("chat")


@pytest.fixture(scope="session")
def state(agent: ModuleType) -> ModuleType:
    return import_target("state")


@pytest.fixture(scope="session")
def desk(agent: ModuleType) -> ModuleType:
    return import_target("desk")


@pytest.fixture(scope="session")
def metrics(tracing: ModuleType) -> ModuleType:
    return import_target("metrics")


@pytest.fixture(scope="session")
def store(tracing: ModuleType) -> ModuleType:
    return import_target("store")


@pytest.fixture(scope="session")
def ops(metrics: ModuleType) -> ModuleType:
    return import_target("ops")


@pytest.fixture(scope="session")
def replay(ops: ModuleType) -> ModuleType:
    return import_target("replay")


@pytest.fixture
def play() -> Callable[..., Any]:
    """在虚拟时间里运行一个协程：所有等待立刻到点。"""
    clock = Clock()
    return lambda coroutine: run_virtual(clock, coroutine)

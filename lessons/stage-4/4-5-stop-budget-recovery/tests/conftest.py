"""从本次判题指定的目录导入 Agent 和给定的几个模块。"""

import random
import time
from collections.abc import Callable
from types import ModuleType
from typing import Any

import pytest
from fakes import Clock, run_virtual
from lesson_kit import import_target


@pytest.fixture(scope="session")
def agent() -> ModuleType:
    return import_target("agent")


@pytest.fixture(scope="session")
def state(agent: ModuleType) -> ModuleType:
    return import_target("state")


@pytest.fixture(scope="session")
def chat(agent: ModuleType) -> ModuleType:
    return import_target("chat")


@pytest.fixture
def play(agent: ModuleType, monkeypatch: pytest.MonkeyPatch) -> Callable[..., Any]:
    """在虚拟时间里运行一个协程：所有等待立刻到点，时钟照样往前走。"""
    clock = Clock()
    # 用 time.monotonic 算时间也可以，和事件循环看到的是同一个时钟
    for name in ("monotonic", "perf_counter", "time"):
        original = getattr(time, name)
        for attribute, value in list(vars(agent).items()):
            if value is original:
                monkeypatch.setattr(agent, attribute, clock.read)
        if getattr(agent, "time", None) is time:
            monkeypatch.setattr(time, name, clock.read)
    random.seed(7)
    return lambda coroutine: run_virtual(clock, coroutine)

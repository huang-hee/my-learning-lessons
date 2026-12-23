"""按 LESSON_TARGET 加载学习者的实现。"""

import os
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from types import ModuleType
from typing import Any

import pytest
from langsmith import utils
from lesson_kit import explain, import_target


@dataclass(frozen=True)
class Target:
    support: ModuleType
    manual: ModuleType
    workflow: ModuleType
    manual_notice: ModuleType
    graph_notice: ModuleType


@pytest.fixture(scope="session")
def target() -> Target:
    names = ("support", "manual", "workflow", "manual_notice", "graph_notice")
    return Target(*(import_target(name) for name in names))


@pytest.fixture(scope="session", autouse=True)
def disable_legacy_tracing() -> None:
    # 支持从设置过 LangChain 旧版开关的终端启动判题。
    os.environ.pop("LANGCHAIN_TRACING", None)
    os.environ.pop("LANGCHAIN_HANDLER", None)


@contextmanager
def tracing_switched_on() -> Iterator[None]:
    """像终端里开着上报那样。langsmith 的发送被换掉，什么都不会发出去。"""
    with pytest.MonkeyPatch.context() as patch:
        patch.setenv("LANGSMITH_TRACING", "true")
        patch.setenv("LANGSMITH_ENDPOINT", "http://127.0.0.1:9")
        for name in ("create_run", "update_run"):
            patch.setattr(f"langsmith.client.Client.{name}", lambda *args, **options: None)
        utils.get_env_var.cache_clear()  # type: ignore[attr-defined]
        try:
            yield
        finally:
            patch.undo()
            utils.get_env_var.cache_clear()  # type: ignore[attr-defined]


def as_state(result: object, name: str) -> dict[str, Any]:
    if isinstance(result, dict):
        return result
    hint = "是不是忘了 return" if result is None else "用 version='v2' 时，它在 .value 里"
    pytest.fail(
        explain(
            f"{name} 要返回状态。{hint}",
            expected="状态字典",
            actual=None if result is None else type(result).__name__,
        )
    )

from collections.abc import AsyncIterator, Callable
from contextlib import AbstractAsyncContextManager, asynccontextmanager
from pathlib import Path
from types import ModuleType
from typing import Any

import pytest
from lesson_kit import explain, import_target, lesson_dir, target_dir

GIVEN = ["policies.py", "outside.py", "lab.py", "server.py", "incident.txt"]

OpenLab = Callable[..., AbstractAsyncContextManager[Any]]


def text_of(path: Path) -> str:
    return "\n".join(path.read_text(encoding="utf-8").splitlines()) if path.exists() else ""


@pytest.fixture(scope="session", autouse=True)
def given_files() -> None:
    """实验台、日志和外部系统是判题的依据，改过就判不准。"""
    changed = [
        name
        for name in GIVEN
        if text_of(target_dir() / name) != text_of(lesson_dir() / "starter" / name)
    ]
    if changed:
        raise AssertionError(
            explain(
                f"{'、'.join(changed)} 和起始代码里的不一样，判题要靠它们",
                expected="只改 desk.py、diagnosis.py、recheck.py，其余从课程的 starter 复制回来",
                actual="改动过，或者文件不见了",
            )
        )


@pytest.fixture(scope="session")
def desk() -> ModuleType:
    return import_target("desk")


@pytest.fixture(scope="session")
def lab(desk: ModuleType) -> ModuleType:
    return import_target("lab")


@pytest.fixture
def open_lab(desk: ModuleType, lab: ModuleType) -> OpenLab:
    """打开一个接着学习者的 Desk 的实验台。"""

    @asynccontextmanager
    async def opened(*args: Any) -> AsyncIterator[Any]:
        async with lab.Lab(desk.Desk, *args) as opened_lab:
            yield opened_lab

    return opened

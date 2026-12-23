"""导入学习者的模块，准备判题自己的几份虚构 Skill。"""

import logging
from collections.abc import Callable
from pathlib import Path
from types import ModuleType
from typing import Any

import pytest
from fakes import make_skills
from lesson_kit import call_within, import_target


@pytest.fixture(scope="session")
def loader() -> ModuleType:
    return import_target("skill_loader")


@pytest.fixture(scope="session")
def session_module(loader: ModuleType) -> ModuleType:
    return import_target("skill_session")


@pytest.fixture
def skills(tmp_path: Path) -> Path:
    return make_skills(tmp_path / "skills")


@pytest.fixture
def open_session(session_module: ModuleType, skills: Path) -> Callable[..., Any]:
    """扫描 skills 目录，开始一次对话。collect 是起始代码给好的。"""
    catalog = import_target("skill_catalog")

    def start(root: Path = skills, trusted: bool = True, **options: Any) -> Any:
        source = catalog.Source("判题", root, trusted=trusted)
        entries = call_within(lambda: catalog.collect([source], **options), seconds=5)
        return call_within(lambda: session_module.SkillSession(entries), seconds=3)

    return start


@pytest.fixture
def session(open_session: Callable[..., Any]) -> Any:
    return open_session()


@pytest.fixture(autouse=True)
def quiet_logs() -> None:
    logging.getLogger().setLevel(logging.CRITICAL)

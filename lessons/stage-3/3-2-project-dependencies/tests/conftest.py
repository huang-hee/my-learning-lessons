"""判题测试的公共夹具。

记录要求、按 LESSON_TARGET 找被测代码、把异常写成三段式说明，都由 lesson-kit 的判题插件负责。
这一节被测的是一整个项目：checker 把它复制到临时目录，离线装出干净的环境，各条要求共用结果。
"""

import tempfile
from collections.abc import Iterator
from pathlib import Path

import pytest
from lesson_kit import target_dir

from lesson_support.checker import Checker


@pytest.fixture(scope="session")
def checker(request: pytest.FixtureRequest) -> Iterator[Checker]:
    report: str | None = request.config.getoption("xmlpath", default=None)
    # 课程 CLI 在自己的临时目录里写报告，判题进程异常退出时也会清理该目录。
    parent = Path(report).resolve().parent if report else None
    if parent is not None and not parent.is_dir():
        parent = None
    with tempfile.TemporaryDirectory(prefix="lesson-3-2-", dir=parent) as workdir:
        yield Checker(target_dir(), Path(workdir))

"""判题测试的公共夹具。

记录要求、按 LESSON_TARGET 找被测代码、把异常写成三段式说明，都由 lesson-kit 的判题插件负责。
"""

import json
import tempfile
from collections.abc import Iterator
from pathlib import Path
from types import ModuleType

import pytest
from lesson_kit import import_target

# 大日志：每行约 0.9 KB，一共约 32 MB。整个读进内存时，解码后的字符串加上切出来的行有一百多 MB
BIG_LINES = 36_000


@pytest.fixture(scope="session")
def eventlog() -> ModuleType:
    return import_target("eventlog")


@pytest.fixture(scope="session")
def big_log() -> Iterator[Path]:
    """判题时现场生成的大日志，判题结束（包括按 Ctrl+C 中断）时连同目录一起删掉。"""
    with tempfile.TemporaryDirectory(prefix="lesson-3.4-") as directory:
        path = Path(directory) / "events.jsonl"
        text = "字" * 300
        with open(path, "w", encoding="utf-8") as file:
            for seq in range(BIG_LINES):
                event = {"seq": seq, "type": "token", "text": text}
                file.write(json.dumps(event, ensure_ascii=False) + "\n")
        yield path


@pytest.fixture
def workdir() -> Iterator[Path]:
    """每条用例一个空目录，用完删掉。"""
    with tempfile.TemporaryDirectory(prefix="lesson-3.4-") as directory:
        yield Path(directory)

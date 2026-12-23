"""判不过时，说明有没有指出真正的原因。

正确写法在 correct/，错误实现在 wrong/，由 pnpm check:lessons 判，
只核对过没过。说明的文字在这里核对。
不在判题范围内（判题只跑 tests/），改了判题之后单独运行：
uv run --locked pytest judge_checks
"""

import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

LESSON_DIR = Path(__file__).resolve().parents[1]
TOOLS = "tool_models.py"
CHAT = "chat_models.py"

type Edit = tuple[str, str, str]


def variant(target: Path, edits: list[Edit]) -> None:
    shutil.copytree(LESSON_DIR / "solution", target, dirs_exist_ok=True)
    for file, old, new in edits:
        source = (target / file).read_text(encoding="utf-8")
        assert old in source, f"参考答案里找不到 {old!r}，更新这里的变体"
        (target / file).write_text(source.replace(old, new), encoding="utf-8")


def judge(target: Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [
            sys.executable,
            "-m",
            "pytest",
            "-c",
            str(LESSON_DIR / "pyproject.toml"),
            str(LESSON_DIR / "tests"),
            "-q",
            "-p",
            "no:cacheprovider",
        ],
        cwd=LESSON_DIR,
        env={**os.environ, "LESSON_TARGET": str(target)},
        capture_output=True,
        encoding="utf-8",
        timeout=50,
        check=False,
    )


# 改坏一处，说明里要出现的文字
MESSAGES: dict[str, tuple[list[Edit], list[str]]] = {
    "代码抛异常": (
        [(CHAT, "from_attributes=True", "from_attributes=False")],
        ["chat_models.py 第", "SessionBody.model_validate(row)"],
    ),
    "parse_chat_request 忘了 return": (
        [(CHAT, "        return ChatRequest.model", "        ChatRequest.model")],
        ["parse_chat_request 没有返回值，是不是有分支忘了 return"],
    ),
    "parse_tool_call 忘了 return": (
        [(TOOLS, "        return model.model_validate", "        model.model_validate")],
        ["没有返回值，是不是有分支忘了 return"],
    ),
    "未知工具写成英文": (
        [(TOOLS, "未知工具：{name}", "unknown tool {name}")],
        ["实际：unknown tool missing_"],
    ),
}


@pytest.mark.timeout(60)
@pytest.mark.parametrize("name", MESSAGES)
def test_message(tmp_path: Path, name: str) -> None:
    """判不过时，说明要指出真正的原因；代码抛异常时带上学习者自己文件里的那一行。"""
    edits, texts = MESSAGES[name]
    variant(tmp_path, edits)
    output = judge(tmp_path).stdout
    for text in texts:
        assert text in output, output[-3000:]

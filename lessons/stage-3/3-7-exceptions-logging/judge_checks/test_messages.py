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
EXEC = "executor.py"
LOGS = "request_logs.py"
APP = "app_logging.py"

type Edit = tuple[str, str, str]

GATHER = """
    import asyncio

    outcomes = await asyncio.gather(
        *(run_tool(tool, arguments) for tool, arguments in calls), return_exceptions=True
    )
    for index, outcome in enumerate(outcomes, start=1):
        if isinstance(outcome, ToolError):
            outcome.add_note(f"第 {index} 个工具调用失败")
            failures.append(outcome)
        elif isinstance(outcome, BaseException):
            raise outcome
        else:
            results.append(outcome)
"""
LOOP = """    for index, (tool, arguments) in enumerate(calls, start=1):
        try:
            results.append(await run_tool(tool, arguments))
        except ToolError as error:
            error.add_note(f"第 {index} 个工具调用失败")
            failures.append(error)
"""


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
        [(APP, '"version": 1', '"version": 9')],
        ["位置：app_logging.py 第", "logging.config.dictConfig("],
    ),
    "格式器里有笔误": (
        [(LOGS, "import json\n", "")],
        [
            "NameError: name 'json' is not defined",
            "request_logs.py 第",
            "位置：request_logs.py 第",
            "return json.dumps(data)",
        ],
    ),
    "make_handler 忘了 return": (
        [(LOGS, "    return handler\n", "")],
        ["make_handler 要返回创建好的处理器，是不是忘了 return"],
    ),
    "工具放进 asyncio.gather": (
        [(EXEC, LOOP, GATHER)],
        ["用 asyncio.gather、create_task 放进别的任务", "2 failed, 8 passed"],
    ),
    "create_task 写在 handle_request 里": (
        [
            (LOGS, "import json\n", "import asyncio\nimport json\n"),
            (LOGS, "await run_batch(calls)", "await asyncio.create_task(run_batch(calls))"),
        ],
        ["中断会越过 handle_request", "位置：request_logs.py 第", "asyncio.create_task("],
    ),
    "原因链断了": ([(EXEC, "from error", "from None")], ["__cause__ 是 None"]),
    "编号串线": (
        [(LOGS, "        request_number.reset(token)\n", "        del token\n")],
        ["'after-cancelled': 'req-cancelled'"],
    ),
    "异常消息写进日志": (
        [
            (
                LOGS,
                '"type": type(error).__name__,\n',
                '"type": type(error).__name__,\n        "message": str(error),\n',
            )
        ],
        ["'tool_batch_failed' 那一行的 error 字段"],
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

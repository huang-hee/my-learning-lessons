"""判题自检：没满足要求时，说明里要写出出错的调用和要改的地方。

不在判题范围内（判题只跑 tests/），改了判题之后单独运行：
uv run --locked pytest judge_checks
其他正确写法在 correct/cases.json，写错了的写法在 wrong/cases.json，由 pnpm check:lessons 检查。
"""

import os
import subprocess
import sys
from pathlib import Path

import pytest

LESSON_DIR = Path(__file__).resolve().parent.parent
SOLUTION = (LESSON_DIR / "solution" / "registry.py").read_text(encoding="utf-8")
STARTER = (LESSON_DIR / "starter" / "registry.py").read_text(encoding="utf-8")

WITHOUT_SLASH = SOLUTION.replace("payload: str, /) -> str: ...", "payload: str) -> str: ...")


def judge(target: Path, source: str, extra: str) -> subprocess.CompletedProcess[str]:
    """判 source。extra 接在 outcomes.py 末尾。"""
    outcomes = (LESSON_DIR / "starter" / "outcomes.py").read_text(encoding="utf-8")
    (target / "outcomes.py").write_text(outcomes + extra, encoding="utf-8")
    (target / "registry.py").write_text(source, encoding="utf-8")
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


@pytest.mark.timeout(60)
@pytest.mark.parametrize(
    ("source", "extra", "message"),
    [
        (STARTER, "", "registry.register(7, plain)"),
        (WITHOUT_SLASH, "", "Tool.__call__ 的参数后面少了 /"),
        (SOLUTION, "\n\nclass Timeout(TypedDict):\n    seconds: float\n", "把它改回去再判题"),
    ],
    ids=["放行的调用", "少了 /", "没改回 outcomes.py"],
)
def test_message(tmp_path: Path, source: str, extra: str, message: str) -> None:
    result = judge(tmp_path, source, extra)
    assert result.returncode == 1
    assert message in result.stdout

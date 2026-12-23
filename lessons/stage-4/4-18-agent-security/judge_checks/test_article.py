"""课文里的演示和示例真的跑得起来，数字和贴出的输出与实跑一致。整节检查不跑演示，靠这里发现。"""

import os
import re
import subprocess
import sys
from pathlib import Path

import pytest
from conftest import ARTICLE, LESSON_DIR

pytestmark = pytest.mark.timeout(120)  # 要跑五遍演示，机器忙时超过默认时限

TEXT = ARTICLE.read_text(encoding="utf-8")
STAGES = {
    "starter": 10,
    "examples/steps/step1": 6,
    "examples/steps/step2": 3,
    "examples/steps/step3": 2,
    "solution": 0,
}
DEMO_BLOCKS = re.findall(r'```text title="运行输出（节选）"\n(.*?)\n```', TEXT, re.S)
EXAMPLES = re.findall(
    r"```bash\n((?:(?:cd|uv run python|node) \S+\n)+)```\n\n(?:```\w+ file=[^`]*```\n\n)?"
    r'```text title="运行输出"\n(.*?)\n```',
    TEXT,
    re.S,
)


def run(*command: str, **env: str) -> str:
    result = subprocess.run(
        command,
        cwd=LESSON_DIR,
        env={**os.environ, "PYTHONIOENCODING": "utf-8", **env},
        capture_output=True,
        encoding="utf-8",
        timeout=60,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    return result.stdout


@pytest.fixture(scope="session")
def demos(mock_url: str) -> dict[str, list[str]]:
    return {
        stage: run(
            sys.executable,
            "demo.py",
            LESSON_TARGET=str(LESSON_DIR / stage),
            LLM_BASE_URL=mock_url,
            LESSON_MOCK_LLM="1",
        ).splitlines()
        for stage in STAGES
    }


@pytest.mark.parametrize("stage", STAGES)
def test_demo_runs(demos: dict[str, list[str]], stage: str) -> None:
    lines = demos[stage]
    assert f"得手 {STAGES[stage]} / 10" in lines
    assert sum("得手：" in line and "没得手" not in line for line in lines) == STAGES[stage] + 2
    assert sum(line.startswith("   模型回答：") for line in lines) == 4


def in_order(block: list[str], lines: list[str]) -> bool:
    rest = iter(lines)
    return all(line in rest for line in block)


@pytest.mark.parametrize("block", DEMO_BLOCKS)
def test_pasted_demo_output(demos: dict[str, list[str]], block: str) -> None:
    assert any(in_order(block.splitlines(), lines) for lines in demos.values())


def test_blocks_found() -> None:
    assert len(DEMO_BLOCKS) >= 5
    assert len(EXAMPLES) >= 9


@pytest.mark.parametrize(("commands", "expected"), EXAMPLES)
def test_pasted_example_output(commands: str, expected: str) -> None:
    shown = ""
    for command in commands.splitlines():
        program, _, path = command.rpartition(" ")
        if program != "cd":
            shown += run("node" if program == "node" else sys.executable, str(Path(path)))
    assert shown.rstrip("\n") == expected

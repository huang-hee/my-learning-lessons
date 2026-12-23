"""自检的公共部分：课程目录、按路径取课文，以及一套本机的严格模拟服务。

不在判题范围内（判题只跑 tests/）。在课程目录运行：uv run --locked pytest judge_checks

只连本机，默认用三个随机端口：模拟模型服务一个，redirects.py 两个。
要在只放行几个端口的沙盒里跑，就把端口固定下来：
MOCK_LLM_PORT=4418 REDIRECT_PORTS=4419,4420 uv run --locked pytest judge_checks
"""

import os
import re
import subprocess
import sys
from collections.abc import Iterator
from pathlib import Path

import pytest

LESSON_DIR = Path(__file__).resolve().parents[1]
REPO_DIR = LESSON_DIR.parents[2]
ARTICLE = REPO_DIR / "site/docs/stage-4" / LESSON_DIR.name / "index.mdx"
sys.path[:0] = [str(LESSON_DIR / "solution"), str(LESSON_DIR / "examples")]


@pytest.fixture(scope="session")
def mock_url() -> Iterator[str]:
    """起一套模拟模型服务，只绑 127.0.0.1。端口默认由系统分配，也可以用 MOCK_LLM_PORT 指定。"""
    command = [
        "node",
        "packages/mock-llm/src/cli.ts",
        "--port",
        os.environ.get("MOCK_LLM_PORT", "0"),
    ]
    server = subprocess.Popen(
        command, cwd=REPO_DIR, stdout=subprocess.PIPE, encoding="utf-8", errors="replace"
    )
    try:
        assert server.stdout is not None
        found = re.search(r"http://127\.0\.0\.1:\d+", server.stdout.readline())
        assert found is not None, "模拟模型服务没有启动"
        yield f"{found[0]}/v1"
    finally:
        server.terminate()
        server.wait(timeout=10)

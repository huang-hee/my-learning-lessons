"""同一个环境里一个包只能有一个版本：要求冲突时，uv 在锁定时就报错。

运行：uv run python examples/conflict.py（不联网，用本机 uv 缓存里的信息解析）
"""

import os
import subprocess
import tempfile
from pathlib import Path

# region conflict
PYPROJECT = """
[project]
name = "conflict"
version = "0.1.0"
requires-python = ">=3.12"
dependencies = ["pytest==9.2.0", "pluggy<1.0"]
"""
# endregion conflict

with tempfile.TemporaryDirectory() as temp:
    Path(temp, "pyproject.toml").write_text(PYPROJECT, encoding="utf-8")
    env = {key: value for key, value in os.environ.items() if key != "VIRTUAL_ENV"}
    result = subprocess.run(
        [os.environ.get("UV", "uv"), "lock", "--offline", "--quiet"],
        cwd=temp,
        env=env,
        capture_output=True,
        text=True,
    )
    print(result.stderr.strip())

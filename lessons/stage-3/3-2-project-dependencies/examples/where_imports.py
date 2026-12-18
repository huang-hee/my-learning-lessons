"""import 去哪里找模块。运行：uv run python examples/where_imports.py

再用 uv run python -m examples.where_imports 运行一次，对比 sys.path 的第一项。
"""

import sys
from pathlib import Path

import packaging

LESSON = Path(__file__).resolve().parent.parent
LABELS = [
    (Path(sys.prefix).resolve(), "<课程的 .venv>"),
    (Path(sys.base_prefix).resolve(), "<Python 安装目录>"),
    (LESSON, "<课程目录>"),
    (LESSON.parents[2], "<仓库>"),
]


def short(path: str) -> str:
    """把机器相关的长路径换成说明文字。"""
    if not path:
        return "''（当前目录）"
    real = Path(path).resolve()
    for prefix, label in LABELS:
        if real.is_relative_to(prefix):
            rest = real.relative_to(prefix).as_posix()
            return label if rest == "." else f"{label}/{rest}"
    return path


# region path
for index, entry in enumerate(sys.path):
    print(index, short(entry))
print("packaging 来自：", short(packaging.__file__ or ""))
# endregion path

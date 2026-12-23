"""所有代码都写在 __init__.py 里，另外带一个打印 sys.path 的排错命令。"""

import sys
import tomllib
from pathlib import Path

from packaging.requirements import Requirement


def is_pinned(text: str) -> bool:
    specifiers = Requirement(text).specifier
    return len(specifiers) == 1 and all(
        item.operator in ("==", "===") and "*" not in item.version for item in specifiers
    )


def show_search_path() -> None:
    for index, folder in enumerate(sys.path):
        print(index, folder)


def main() -> int:
    target = Path(sys.argv[1] if sys.argv[1:] else "pyproject.toml")
    if target.name == "--where":
        show_search_path()
        return 0
    data = tomllib.loads(target.read_text(encoding="utf-8"))
    every = [data.get("project", {}).get("dependencies", [])]
    every += data.get("dependency-groups", {}).values()
    loose = [text for group in every for text in group if type(text) is str and not is_pinned(text)]
    print("\n".join(loose) or "ok")
    return min(len(loose), 1)

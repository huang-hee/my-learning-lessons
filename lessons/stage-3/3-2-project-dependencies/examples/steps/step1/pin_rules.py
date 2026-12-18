"""判断 pyproject.toml 里的依赖有没有写死版本。"""

import tomllib
from typing import Any

from packaging.requirements import Requirement

type Finding = tuple[str, str]  # （写在哪一组，依赖的原样写法）


def is_pinned(text: str) -> bool:
    """写死了版本：只有一个 == 约束，版本号里没有通配符 *。"""
    specifiers = list(Requirement(text).specifier)
    return (
        len(specifiers) == 1
        and specifiers[0].operator in ("==", "===")
        and "*" not in specifiers[0].version
    )


def find_unpinned(data: dict[str, Any]) -> list[Finding]:
    """找出 [project] 的 dependencies 和各个依赖组里没写死版本的依赖。"""
    groups = {"dependencies": data.get("project", {}).get("dependencies", [])}
    for name, items in data.get("dependency-groups", {}).items():
        groups[f"dependency-groups.{name}"] = items
    found: list[Finding] = []
    for where, items in groups.items():
        for item in items:
            # 依赖组里还可以写 {include-group = "…"}，它不是依赖，跳过
            if isinstance(item, str) and not is_pinned(item):
                found.append((where, item))
    return found


def load(path: str) -> dict[str, Any]:
    with open(path, "rb") as file:
        return tomllib.load(file)

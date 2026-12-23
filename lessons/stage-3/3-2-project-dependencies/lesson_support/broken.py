"""把学习者的 is_pinned 换成有错的版本，看他自己的测试能不能发现。

只改临时目录里的项目副本。开发环境用可编辑方式安装，改源文件就能生效。
"""

import ast
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path

from lesson_support.project import python_files

RULE = "is_pinned"


@dataclass(frozen=True)
class Breakage:
    """一类误判：例子、判断条件，以及有错的版本给出的答案。

    condition 里的 parts 是版本约束拆开后的各段，如 [">=0.17", "<0.18"]，没写版本时是空的。
    """

    example: str
    condition: str
    answer: bool


# 写死的判成没写死：必须被发现
PINNED_AS_LOOSE = Breakage(
    "httpx==0.29.0",
    "len(parts) == 1 and parts[0].startswith('==') and '*' not in parts[0]",
    False,
)
# 没写死的判成写死：三类里至少有一类被发现
LOOSE_AS_PINNED = (
    Breakage("httpx>=0.28", "any(not part.startswith('==') for part in parts)", True),
    Breakage("httpx", "not parts", True),
    Breakage(
        "mypy==2.*",
        "bool(parts) and all(part.startswith('==') and '*' in part for part in parts)",
        True,
    ),
)

# 追加到模块末尾，盖住原来的函数；别的写法仍由原来的函数判断
_OVERRIDE = """

_unbroken_is_pinned = is_pinned


def is_pinned(*args, **kwargs):
    from packaging.requirements import InvalidRequirement, Requirement

    try:
        text = str(Requirement(str([*args, *kwargs.values()][0])).specifier)
    except (IndexError, InvalidRequirement):
        return _unbroken_is_pinned(*args, **kwargs)
    parts = [part for part in text.split(",") if part]
    if {condition}:
        return {answer}
    return _unbroken_is_pinned(*args, **kwargs)
"""


def find_rule(package: Path) -> Path | None:
    """定义 is_pinned 的文件；顶层没有这个函数时返回 None。"""
    for path in python_files(package):
        try:
            tree = ast.parse(path.read_text(encoding="utf-8"))
        except (SyntaxError, UnicodeDecodeError, ValueError):
            continue
        for node in tree.body:
            if isinstance(node, ast.FunctionDef) and node.name == RULE:
                return path
    return None


@contextmanager
def broken(path: Path, breakage: Breakage) -> Iterator[None]:
    original = path.read_bytes()
    code = _OVERRIDE.format(condition=breakage.condition, answer=breakage.answer)
    try:
        path.write_bytes(original.rstrip() + b"\n" + code.encode())
        yield
    finally:
        path.write_bytes(original)

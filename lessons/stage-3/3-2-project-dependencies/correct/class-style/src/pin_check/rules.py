from __future__ import annotations

import tomllib
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path

from packaging.requirements import Requirement


def is_pinned(text: str) -> bool:
    match list(Requirement(text).specifier):
        case [only]:
            return only.operator in {"==", "==="} and not only.version.endswith(".*")
        case _:
            return False


@dataclass
class Report:
    path: Path

    def groups(self) -> Iterator[tuple[str, list[object]]]:
        data = tomllib.loads(self.path.read_text(encoding="utf-8"))
        yield "dependencies", data.get("project", {}).get("dependencies", [])
        yield from data.get("dependency-groups", {}).items()

    def lines(self) -> list[str]:
        return [
            f"{item} [{group}]"
            for group, items in self.groups()
            for item in items
            if isinstance(item, str) and not is_pinned(item)
        ]

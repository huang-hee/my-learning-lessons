"""新模块：按 strict 写，用到旧模块里的函数。"""

from old_report import total


def over_quota(rows: list[dict[str, int]], limit: int) -> bool:
    used: int = total(rows)
    return used > limit


def warn(limit):
    return f"上限 {limit}"

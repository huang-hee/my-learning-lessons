"""另一种正确写法：能用标准库就用标准库，参数用别的名字，多接受一个可选参数。"""

import copy
import logging
from collections import Counter
from collections.abc import Iterable, Mapping
from decimal import ROUND_HALF_UP, Decimal
from operator import itemgetter
from typing import Any

logger = logging.getLogger(__name__)


def merge_settings(base: Mapping[str, Any], changes: Mapping[str, Any]) -> dict[str, Any]:
    merged, extra = copy.deepcopy((dict(base), dict(changes)))
    nested = {
        key: merged[key] | value
        for key, value in extra.items()
        if isinstance(value, dict) and isinstance(merged.get(key), dict)
    }
    return copy.deepcopy(merged | extra | nested)


def append_message(
    new: dict[str, str], history: list[dict[str, str]] | None = None, *, limit: int | None = None
) -> list[dict[str, str]]:
    history = history if history is not None else []
    history += [new]
    if limit is not None:
        del history[:-limit]
    logger.debug("消息数：%d", len(history))
    return history


def last_user_text(messages: Iterable[Mapping[str, str]], default: str | None = None) -> str | None:
    texts = (m["content"] for m in reversed(list(messages)) if m.get("role") == "user")
    return next(texts, default)


def progress_percent(done: int, total: int) -> int:
    if total == 0:
        return 0
    percent = Decimal(done) * 100 / Decimal(total)
    return int(percent.quantize(Decimal(1), rounding=ROUND_HALF_UP))


def rank_tools(calls: Iterable[Mapping[str, str]]) -> list[tuple[str, int]]:
    by_name = sorted(Counter(map(itemgetter("tool"), calls)).items())
    return sorted(by_name, key=itemgetter(1), reverse=True)

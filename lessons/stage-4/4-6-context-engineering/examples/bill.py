"""示例共用：按前缀缓存算一串请求的输入费用。倍率要换成自己所用模型的。"""

from collections.abc import Sequence
from dataclasses import dataclass
from itertools import chain

import use_solution  # noqa: F401
from chat import ChatMessage
from tokens import pieces
from tools import tool_definitions


# region shared-prefix
def shared_prefix(left: Sequence[str], right: Sequence[str]) -> int:
    """从头开始连续相同的有几片。第一处不同之后，再相同也不算。"""
    length = 0
    for first, second in zip(left, right, strict=False):
        if first != second:
            break
        length += 1
    return length


# endregion shared-prefix


def request_pieces(messages: Sequence[ChatMessage]) -> list[str]:
    return list(chain(pieces(tool_definitions()), *map(pieces, messages)))


# region bill
@dataclass(frozen=True)
class Rates:
    write: float = 1.25  # 写入缓存的输入，按原价的几倍算
    read: float = 0.1  # 命中缓存的输入
    minimum: int = 1024  # 前缀短于这个长度就不缓存


def bill(requests: Sequence[list[str]], rates: Rates) -> tuple[int, int, float]:
    """返回输入总量、命中的数量、费用。费用以「一片原价输入」为单位。"""
    total = hit = 0
    cost = 0.0
    previous: list[str] = []
    for request in requests:
        same = shared_prefix(previous, request)
        same = same if same >= rates.minimum else 0
        fresh = len(request) - same
        total, hit = total + len(request), hit + same
        cost += same * rates.read + fresh * (rates.write if len(request) >= rates.minimum else 1)
        previous = request
    return total, hit, cost


# endregion bill

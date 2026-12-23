"""教学用的计数办法。真实的 token 数要用服务商的计数接口或返回的用量。"""

import json
import re

from chat import ChatMessage
from tools import tool_definitions

# region pieces
# 连续的字母、数字每 1～4 个算一片，其他字符各算一片
PIECE = re.compile(r"[A-Za-z0-9_]{1,4}|.", re.DOTALL)


def pieces(value: object) -> list[str]:
    return PIECE.findall(json.dumps(value, ensure_ascii=False, separators=(",", ":")))


def count_message(message: ChatMessage) -> int:
    return len(pieces(message))


def count_tools() -> int:
    return len(pieces(tool_definitions()))


# endregion pieces

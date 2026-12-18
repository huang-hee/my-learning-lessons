"""本地教学分词器和请求格式。"""

import json
import re
from dataclasses import asdict

from context_input import Request

# region tokenize
# ASCII 字母、数字和下划线每 1～4 个为一片，其他字符各为一片。
PIECE = re.compile(r"[A-Za-z0-9_]{1,4}|.", re.DOTALL)


def request_tokens(request: Request) -> tuple[str, ...]:
    wire = json.dumps(asdict(request), ensure_ascii=False, separators=(",", ":"))
    return tuple(PIECE.findall(wire))


def count_tokens(request: Request) -> int:
    return len(request_tokens(request))


# endregion tokenize

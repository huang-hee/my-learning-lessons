"""用 extract_tb 取栈帧，字段多写几个，用 logger.exception，编号由格式器读取。"""

import json
import logging
import time
import traceback
from collections.abc import Sequence
from contextvars import ContextVar
from datetime import datetime
from typing import Any, TextIO

from executor import ToolCall, run_batch

current: ContextVar[dict[str, Any] | None] = ContextVar("current", default=None)


def describe(error: BaseException, depth: int = 20) -> dict[str, Any]:
    node: dict[str, Any] = {
        "type": type(error).__qualname__,
        "module": type(error).__module__,
        "frames": [
            {"file": f.filename, "function": f.name, "line": f.lineno, "column": f.colno}
            for f in traceback.extract_tb(error.__traceback__)
        ],
        "cause": None,
        "children": [],
    }
    if depth == 0:
        return node | {"truncated": True}
    before = error.__cause__ or (None if error.__suppress_context__ else error.__context__)
    if before:
        node["cause"] = describe(before, depth - 1)
    for child in getattr(error, "exceptions", ()):
        node["children"].append(describe(child, depth - 1))
    return node


class Line(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        row = {
            "request_id": (current.get() or {}).get("request_id"),
            "event": record.getMessage(),
            "level": record.levelname,
            "time": datetime.now().astimezone().isoformat(),
            "pid": record.process,
            "where": f"{record.module}:{record.lineno}",
        }
        if record.exc_info:
            row["error"] = describe(record.exc_info[1])  # type: ignore[arg-type]
            row["arguments"] = "[REDACTED]"
        if hasattr(record, "duration_ms"):
            row["duration_ms"] = record.duration_ms
        return json.dumps(row, ensure_ascii=False)


def make_handler(stream: TextIO) -> logging.StreamHandler[TextIO]:
    handler = logging.StreamHandler(stream)
    handler.setFormatter(Line())
    return handler


async def handle_request(
    request_id: str, calls: Sequence[ToolCall], logger: logging.Logger
) -> list[str]:
    before = current.get()
    current.set({**(before or {}), "request_id": request_id})
    started = time.perf_counter()
    try:
        return await run_batch(calls)
    except ExceptionGroup:
        spent = round((time.perf_counter() - started) * 1000)
        logger.exception("tool_batch_failed", extra={"duration_ms": spent})
        raise
    finally:
        current.set(before)

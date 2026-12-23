"""不写 Filter 和 Formatter：自定义一个处理器，栈帧自己沿 tb_next 走。"""

import json
import logging
import sys
from collections.abc import Sequence
from contextvars import ContextVar
from datetime import UTC, datetime
from typing import Any, TextIO

from executor import ToolCall, run_batch

request_id_var: ContextVar[str] = ContextVar("request_id")


def frames(error: BaseException) -> list[dict[str, Any]]:
    result = []
    step = error.__traceback__
    while step:
        code = step.tb_frame.f_code
        name = code.co_filename.replace("\\", "/").rpartition("/")[2]
        result.append({"file": name, "function": code.co_name, "line": step.tb_lineno})
        step = step.tb_next
    return result


def as_tree(error: BaseException) -> dict[str, Any]:
    tree: dict[str, Any] = {"type": error.__class__.__name__, "frames": frames(error)}
    if error.__cause__ is not None:
        tree["cause"] = as_tree(error.__cause__)
    elif error.__context__ is not None and not error.__suppress_context__:
        tree["cause"] = as_tree(error.__context__)
    if isinstance(error, BaseExceptionGroup):
        tree["children"] = [as_tree(item) for item in error.exceptions]
    return tree


class JsonHandler(logging.StreamHandler[TextIO]):
    def format(self, record: logging.LogRecord) -> str:
        row: dict[str, Any] = {
            "time": datetime.fromtimestamp(record.created, UTC).strftime("%Y-%m-%dT%H:%M:%S.%fZ"),
            "level": record.levelname,
            "event": record.getMessage(),
            "request_id": request_id_var.get(None),
        }
        if record.exc_info and record.exc_info[1]:
            row["error"] = as_tree(record.exc_info[1])
        row |= getattr(record, "fields", {})
        return json.dumps(row)


def make_handler(stream: TextIO) -> JsonHandler:
    return JsonHandler(stream)


async def handle_request(
    request_id: str, calls: Sequence[ToolCall], logger: logging.Logger
) -> list[str]:
    token = request_id_var.set(request_id)
    try:
        results = await run_batch(calls)
    except ExceptionGroup:
        error = sys.exception()
        assert error is not None
        logger.error(
            "tool_batch_failed",
            extra={
                "fields": {"error": as_tree(error), "arguments": "[REDACTED]", "failed": len(calls)}
            },
        )
        raise
    else:
        return results
    finally:
        request_id_var.reset(token)

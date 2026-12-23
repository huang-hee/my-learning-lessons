# region imports
import json
import logging
import traceback
from collections.abc import Sequence
from contextvars import ContextVar
from datetime import UTC, datetime
from pathlib import Path
from typing import TextIO

from executor import ToolCall, run_batch

request_number: ContextVar[str | None] = ContextVar("request_number", default=None)
# endregion imports


# region error-tree
def short_path(filename: str) -> str:
    """只留最后两段，如 3.7/executor.py、asyncio/runners.py，不带本机目录。"""
    return "/".join(Path(filename).parts[-2:])


def error_tree(error: BaseException, ancestors: frozenset[int] = frozenset()) -> dict[str, object]:
    info: dict[str, object] = {
        "type": type(error).__name__,
        "frames": [
            {
                "file": short_path(frame.f_code.co_filename),
                "function": frame.f_code.co_name,
                "line": line,
            }
            for frame, line in traceback.walk_tb(error.__traceback__)
        ],
    }
    if id(error) in ancestors:
        return info

    parents = ancestors | {id(error)}
    cause = error.__cause__
    if cause is None and not error.__suppress_context__:
        cause = error.__context__
    if cause is not None:
        info["cause"] = error_tree(cause, parents)
    if isinstance(error, BaseExceptionGroup):
        info["children"] = [error_tree(child, parents) for child in error.exceptions]
    return info


# endregion error-tree


# region filter
class RequestFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        record.__dict__["request_id"] = request_number.get()
        return True


# endregion filter


# region formatter
class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        fields = record.__dict__
        data: dict[str, object] = {
            "time": datetime.fromtimestamp(record.created, UTC).isoformat(timespec="milliseconds"),
            "level": record.levelname,
            "request_id": fields.get("request_id"),
            "event": record.getMessage(),
            "logger": record.name,
        }
        if record.exc_info and record.exc_info[1]:
            data["error"] = error_tree(record.exc_info[1])
        for name in ("error", "arguments"):
            if name in fields:
                data[name] = fields[name]
        return json.dumps(data)


# endregion formatter


# region handler
def make_handler(stream: TextIO) -> logging.StreamHandler[TextIO]:
    handler = logging.StreamHandler(stream)
    handler.addFilter(RequestFilter())
    handler.setFormatter(JsonFormatter())
    return handler


# endregion handler


# region boundary
async def handle_request(
    request_id: str, calls: Sequence[ToolCall], logger: logging.Logger
) -> list[str]:
    token = request_number.set(request_id)
    try:
        return await run_batch(calls)
    except ExceptionGroup as error:
        logger.error(
            "tool_batch_failed",
            extra={"error": error_tree(error), "arguments": "[REDACTED]"},
        )
        raise
    finally:
        request_number.reset(token)


# endregion boundary

# region imports
import json
import logging
import traceback
from collections.abc import Sequence
from contextvars import ContextVar
from typing import TextIO

from executor import ToolCall, run_batch

request_number: ContextVar[str | None] = ContextVar("request_number", default=None)
# endregion imports


# region error-tree
def error_tree(error: BaseException, ancestors: frozenset[int] = frozenset()) -> dict[str, object]:
    info: dict[str, object] = {
        "type": type(error).__name__,
        "frames": [
            {"function": frame.f_code.co_name, "line": line}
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


# region logging
class RequestFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        record.__dict__["request_id"] = request_number.get()
        return True


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        data: dict[str, object] = {
            "level": record.levelname,
            "event": record.getMessage(),
            "request_id": record.__dict__.get("request_id"),
        }
        if "tool_error" in record.__dict__:
            data["error"] = record.__dict__["tool_error"]
            data["arguments"] = "[REDACTED]"
        return json.dumps(data)


def make_handler(stream: TextIO) -> logging.StreamHandler[TextIO]:
    handler = logging.StreamHandler(stream)
    handler.addFilter(RequestFilter())
    handler.setFormatter(JsonFormatter())
    return handler


# endregion logging


# region boundary
async def handle_request(
    request_id: str, calls: Sequence[ToolCall], logger: logging.Logger
) -> list[str]:
    token = request_number.set(request_id)
    try:
        return await run_batch(calls)
    except ExceptionGroup as error:
        logger.error("tool_batch_failed", extra={"tool_error": error_tree(error)})
        raise
    finally:
        request_number.reset(token)


# endregion boundary

# region imports
import json
import logging
from collections.abc import Sequence
from contextvars import ContextVar
from datetime import UTC, datetime
from typing import TextIO

from executor import ToolCall, run_batch

request_number: ContextVar[str | None] = ContextVar("request_number", default=None)
# endregion imports


# region logging
class RequestFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        record.__dict__["request_id"] = request_number.get()
        return True


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        data: dict[str, object] = {
            "time": datetime.fromtimestamp(record.created, UTC).isoformat(timespec="milliseconds"),
            "level": record.levelname,
            "request_id": record.__dict__.get("request_id"),
            "event": record.getMessage(),
            "logger": record.name,
        }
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
    finally:
        request_number.reset(token)


# endregion boundary

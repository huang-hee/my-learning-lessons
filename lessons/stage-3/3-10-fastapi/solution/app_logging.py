"""入口的日志配置，写法同 3.7：处理器只装在根日志器上，一条日志一行 JSON。"""

import json
import logging
import logging.config
from contextvars import ContextVar
from datetime import UTC, datetime
from typing import TextIO

request_number: ContextVar[str | None] = ContextVar("request_number", default=None)


class RequestFilter(logging.Filter):
    """日志没有自带 request_id 时，补上当前请求的编号。"""

    def filter(self, record: logging.LogRecord) -> bool:
        record.__dict__.setdefault("request_id", request_number.get())
        return True


class JsonFormatter(logging.Formatter):
    """这份日志只有服务内部能看，所以保留完整的调用栈和异常消息。"""

    def format(self, record: logging.LogRecord) -> str:
        data: dict[str, object] = {
            "time": datetime.fromtimestamp(record.created, UTC).isoformat(timespec="milliseconds"),
            "level": record.levelname,
            "request_id": record.__dict__.get("request_id"),
            "event": record.getMessage(),
            "logger": record.name,
        }
        if record.exc_info:
            data["traceback"] = self.formatException(record.exc_info)
        return json.dumps(data, ensure_ascii=False)


def configure_logging(stream: TextIO) -> None:
    logging.config.dictConfig(
        {
            "version": 1,
            "disable_existing_loggers": False,
            "filters": {"request": {"()": RequestFilter}},
            "formatters": {"json": {"()": JsonFormatter}},
            "handlers": {
                "json": {
                    "class": "logging.StreamHandler",
                    "stream": stream,
                    "filters": ["request"],
                    "formatter": "json",
                }
            },
            "root": {"level": "INFO", "handlers": ["json"]},
            "loggers": {"httpx": {"level": "WARNING"}, "httpcore": {"level": "WARNING"}},
        }
    )

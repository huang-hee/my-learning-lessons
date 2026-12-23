# region config
import logging
import logging.config
import sys
import threading
from types import TracebackType
from typing import TextIO

from request_logs import make_handler


def configure_logging(stream: TextIO) -> None:
    logging.config.dictConfig(
        {
            "version": 1,
            "disable_existing_loggers": False,
            "filters": {"asyncio_event": {"()": AsyncioFilter}},
            "handlers": {"json": {"()": make_handler, "stream": stream}},
            "root": {"level": "INFO", "handlers": ["json"]},
            "loggers": {
                "httpx": {"level": "WARNING"},
                "httpcore": {"level": "WARNING"},
                "asyncio": {"filters": ["asyncio_event"]},
            },
        }
    )
    sys.excepthook = log_uncaught
    threading.excepthook = log_thread


# endregion config


# region exits
class AsyncioFilter(logging.Filter):
    """没人取结果的任务出错时，消息里拼着带异常原文的 repr：换成固定的事件名，其余记录原样放过。"""

    def filter(self, record: logging.LogRecord) -> bool:
        if record.exc_info:
            record.msg = "uncaught_exception"
            record.args = ()
        return True


def log_uncaught(
    kind: type[BaseException], error: BaseException, trace: TracebackType | None
) -> None:
    if not issubclass(kind, Exception):
        sys.__excepthook__(kind, error, trace)
        return
    logging.getLogger("app").critical("uncaught_exception", exc_info=(kind, error, trace))


def log_thread(info: threading.ExceptHookArgs) -> None:
    # 线程里调用 sys.exit() 也会走到这里。它不是故障，Python 默认也不报
    if info.exc_value is None or isinstance(info.exc_value, SystemExit):
        return
    logging.getLogger("app").error("uncaught_exception", exc_info=info.exc_value)


# endregion exits

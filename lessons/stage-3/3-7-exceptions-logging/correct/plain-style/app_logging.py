"""basicConfig 加 force，第三方日志器逐个调级别。"""

import logging
import sys
import threading
from typing import Any, TextIO

from request_logs import make_handler


def configure_logging(stream: TextIO) -> None:
    logging.basicConfig(level="INFO", handlers=[make_handler(stream)], force=True)
    for name in ("httpx", "httpcore", "urllib3"):
        logging.getLogger(name).setLevel(logging.WARNING)

    def on_uncaught(*info: Any) -> None:
        if info[0] is KeyboardInterrupt:
            return sys.__excepthook__(*info)
        return logging.critical("uncaught_exception", exc_info=info)

    sys.excepthook = on_uncaught
    threading.excepthook = lambda info: on_uncaught(info.exc_type, info.exc_value, None)
    logging.getLogger("asyncio").addFilter(rename_task_error)


def rename_task_error(record: logging.LogRecord) -> bool:
    """没人取结果的任务出错时，消息里有异常原文，换成固定的事件名。"""
    if record.exc_info:
        record.msg, record.args = "background_task_failed", None
    return True

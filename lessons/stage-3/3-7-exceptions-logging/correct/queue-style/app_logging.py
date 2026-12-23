"""日志先进队列，由后台线程写出，退出时写完。"""

import atexit
import logging
import queue
import sys
import threading
from logging.handlers import QueueHandler, QueueListener
from types import TracebackType
from typing import TextIO

from request_logs import make_handler

state: dict[str, QueueListener] = {}


def configure_logging(stream: TextIO) -> None:
    if "listener" in state:
        return
    lines: queue.SimpleQueue[logging.LogRecord] = queue.SimpleQueue()
    handler = QueueHandler(lines)
    handler.setFormatter(make_handler(stream).formatter)
    handler.addFilter(rename)
    root = logging.getLogger()
    root.addHandler(handler)
    root.setLevel("INFO")
    for name in ("httpx", "httpcore"):
        logging.getLogger(name).setLevel("WARNING")
    listener = QueueListener(lines, logging.StreamHandler(stream))
    listener.start()
    atexit.register(listener.stop)
    state["listener"] = listener
    previous = sys.excepthook

    def hook(kind: type[BaseException], error: BaseException, trace: TracebackType | None) -> None:
        if isinstance(error, KeyboardInterrupt):
            previous(kind, error, trace)
        else:
            root.error("uncaught_exception", exc_info=error)

    sys.excepthook = hook
    threading.excepthook = lambda info: root.error("uncaught_exception", exc_info=info.exc_value)


def rename(record: logging.LogRecord) -> logging.LogRecord:
    """asyncio 的消息里有异常原文：换一条新的记录。"""
    if record.name != "asyncio" or not record.exc_info:
        return record
    renamed = logging.makeLogRecord(record.__dict__)
    renamed.msg = "task_failed"
    return renamed

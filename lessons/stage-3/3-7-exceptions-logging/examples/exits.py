"""哪些出口会绕过日志格式，接住以后又变成什么样。每一种都在单独的进程里跑一遍。"""

import asyncio
import atexit
import gc
import logging
import subprocess
import sys
import threading
import warnings
from concurrent.futures import ThreadPoolExecutor

SECRET = "demo-secret"


class SafeFormatter(logging.Formatter):
    """只写事件和异常类型，不写异常消息。"""

    def format(self, record: logging.LogRecord) -> str:
        kind = record.exc_info[0].__name__ if record.exc_info else "-"
        return f"LOG {record.levelname} {record.name} | {record.getMessage()} | {kind}"


# region cases
def main_thread():
    raise RuntimeError(f"启动失败 {SECRET}")


def other_thread():
    thread = threading.Thread(target=main_thread)
    thread.start()
    thread.join()


def task():
    async def refresh():
        raise ConnectionError(f"缓存断开 {SECRET}")

    async def main():
        asyncio.create_task(refresh())
        await asyncio.sleep(0.01)
        gc.collect()

    asyncio.run(main())


def cleanup():
    class Client:
        def __del__(self):
            raise OSError(f"关闭失败 {SECRET}")

    Client()


def at_exit():
    atexit.register(main_thread)


def warning():
    warnings.warn(f"参数已弃用 {SECRET}", stacklevel=2)


def own_handler():
    logging.getLogger("vendor").warning("连接断开 %s", SECRET)


def broken_format():
    logging.getLogger("app").warning("重试 %d 次", SECRET)


def pool():
    with ThreadPoolExecutor() as executor:
        executor.submit(main_thread)


# endregion cases


# region guard
class SafeHandler(logging.StreamHandler):
    def handleError(self, record):
        error = sys.exception()
        self.stream.write(f"LOG ERROR {record.name} | logging_failed | {type(error).__name__}\n")


class AsyncioFilter(logging.Filter):
    def filter(self, record):
        if record.exc_info:
            record.msg = "uncaught_exception"
            record.args = ()
        return True


def log_error(error):
    logging.getLogger("app").error("uncaught_exception", exc_info=error)


def guard():
    sys.excepthook = lambda kind, error, trace: log_error(error)
    threading.excepthook = lambda info: log_error(info.exc_value)
    sys.unraisablehook = lambda info: log_error(info.exc_value)
    logging.getLogger("asyncio").addFilter(AsyncioFilter())
    logging.captureWarnings(True)
    vendor = logging.getLogger("vendor")
    vendor.handlers.clear()
    vendor.propagate = True


# endregion guard

CASES = {
    "主线程": main_thread,
    "其他线程": other_thread,
    "asyncio 任务": task,
    "__del__": cleanup,
    "atexit": at_exit,
    "warnings": warning,
    "自带处理器的库": own_handler,
    "格式化出错": broken_format,
    "线程池": pool,
}


def run_one(name: str, guarded: bool) -> None:
    vendor = logging.getLogger("vendor")
    vendor.addHandler(logging.StreamHandler())
    vendor.propagate = False
    handler = (SafeHandler if guarded else logging.StreamHandler)(sys.stdout)
    handler.setFormatter(SafeFormatter())
    logging.basicConfig(handlers=[handler])
    if guarded:
        guard()
    CASES[name]()


def observe(name: str, mode: str) -> str:
    command = [sys.executable, __file__, name, mode]
    result = subprocess.run(command, capture_output=True, encoding="utf-8")
    if not result.stdout + result.stderr:
        return "没有任何输出"
    where = "日志" if "LOG " in result.stdout else "标准错误"
    leaked = SECRET in result.stdout + result.stderr
    return f"{where}，{'有' if leaked else '无'}原文"


if len(sys.argv) > 1:
    run_one(sys.argv[1], sys.argv[2] == "guard")
else:
    for name in CASES:
        print(f"{name}：{observe(name, 'default')} → {observe(name, 'guard')}")

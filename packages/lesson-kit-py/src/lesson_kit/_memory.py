"""被测代码用掉太多内存时停下来，不拖慢整台电脑。

先在正在运行的线程里抛出 MemoryExceeded：纯 Python 的循环会停下，内存随之释放，后面的用例照常判。
打断过一次还涨到一倍半时（如一次 C 调用里就申请很多的 [0] * 10**10）结束整个测试进程。
"""

import os
import subprocess
import sys
import threading
import time
from pathlib import Path

from lesson_kit._describe import thread_location
from lesson_kit._target import target_dir_or_none
from lesson_kit._watchdog import set_async_exc

# 在插件加载时导入，不留到看守线程里：导入学习者的模块时会改 sys.path，这时另一个线程首次导入
# 可能漏掉标准库的目录，报「No module named 'resource'」，看守线程就此退出，后面都没有内存保护
if sys.platform != "win32":
    import resource

LIMIT = int(os.environ.get("LESSON_MEMORY_LIMIT_MB", "2048")) << 20
INTERVAL = 0.1
# 判题命令按这句话认出原因，见 packages/lesson-cli/src/environment.ts
EXCEEDED = "判题进程用的内存太多，已强制结束"


# pytest 会把文件描述符 2 换成临时文件，插件加载时先留一份原来的
_STDERR = os.dup(2)


class MemoryExceeded(BaseException):
    """继承 BaseException：学习者代码里的 except Exception 接不住它。"""


def _peak() -> int:
    """进程用过的最多内存。Windows 上没有 resource 模块，返回 0。"""
    if sys.platform == "win32":
        return 0
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return peak if sys.platform == "darwin" else peak * 1024


def _current() -> int:
    """进程现在用的内存。只在峰值过线以后才查，查一次要启动一个进程。"""
    if sys.platform.startswith("linux"):
        pages = int(Path("/proc/self/statm").read_text().split()[1])
        return pages * os.sysconf("SC_PAGE_SIZE")
    command = ["ps", "-o", "rss=", "-p", str(os.getpid())]
    try:
        done = subprocess.run(command, capture_output=True, text=True, check=False)
        reason = done.stderr.strip() or "没有输出"
    except OSError as error:
        done, reason = None, str(error)
    if done is not None and done.stdout.strip().isdecimal():
        return int(done.stdout) * 1024
    # 沙盒里不让运行 ps，或者进程数到了上限：看守不能就此停掉。
    # 峰值只涨不落，所以 recovered 按它重新定上限
    _State.degraded = f"ps 用不了（{reason}），改按用过的最多内存算，超过上限照样打断"
    return _peak()


def _running_thread() -> int | None:
    """正在运行学习者代码的线程；没有在运行时返回 None，不去打断 pytest 自己。"""
    target = target_dir_or_none()
    mine = threading.get_ident()
    for thread in threading.enumerate():
        if thread.ident != mine and thread_location(thread.ident, target) is not None:
            return thread.ident
    return None


class _State:
    limit = LIMIT
    interrupted = False
    # 保护打了折扣或没有启用的原因，判题结束时写进 pytest 的输出
    degraded: str | None = None


def degraded() -> str | None:
    return _State.degraded


def recovered() -> None:
    """被打断的用例已经结束。释放掉的内存系统不会马上收回，下一条用例从现在的用量算起。"""
    _State.limit = max(LIMIT, _current() + LIMIT // 2)
    _State.interrupted = False


def _watch(stopped: threading.Event) -> None:
    try:
        _check_until(stopped)
    except Exception as error:
        _State.degraded = f"看守线程出错退出了，后面的用例没有内存保护：{error!r}"


def _check_until(stopped: threading.Event) -> None:
    while not stopped.wait(INTERVAL):
        if _peak() < LIMIT:
            continue
        thread = _running_thread()
        if thread is None:
            continue
        used = _current()
        if used <= _State.limit:
            continue
        if not _State.interrupted:
            _State.interrupted = True
            set_async_exc(thread, MemoryExceeded)
            # 给它时间停下来，免得一次超限抛出好几次
            time.sleep(INTERVAL * 5)
        elif used > _State.limit * 3 // 2:
            location = thread_location(thread, target_dir_or_none())
            where = f"，当时在 {location}" if location else ""
            # 直接写到原来的标准错误，pytest 截留不到
            os.write(_STDERR, f"\n{EXCEEDED}{where}\n".encode())
            os._exit(1)


_stopped: threading.Event | None = None


def start_watching() -> None:
    """开始看守。Windows 上查不到用量，不启动。"""
    global _stopped
    if sys.platform == "win32":
        _State.degraded = "没有启用，Windows 上不检查用量"
        return
    if _stopped is None:
        # 先查一次：ps 用不了时一开始就知道，不等到内存超了才发现
        _current()
        _stopped = threading.Event()
        threading.Thread(
            target=_watch, args=(_stopped,), name="lesson-kit-memory", daemon=True
        ).start()


def stop_watching() -> None:
    global _stopped
    if _stopped is not None:
        _stopped.set()
        _stopped = None

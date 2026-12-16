"""到时间还没结束时，打断正在运行的代码，而不结束整个测试进程。

两种打断方式：
- macOS / Linux 的主线程：向主线程发 SIGUSR1，信号处理函数抛出异常。
  正在等待的系统调用（sleep、select、锁）会被信号打断，所以卡在等待里也能打断。
- 其他情况（Windows、非主线程）：用 CPython 的 PyThreadState_SetAsyncExc 在目标线程里抛出异常。
  只在执行 Python 字节码时生效：纯 Python 的死循环能打断，
  卡在一个不返回的 C 调用里（如 time.sleep）打断不了。
"""

import ctypes
import os
import signal
import sys
import threading
import time
from collections import Counter
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from types import FrameType

# 打断后每隔这么久再打断一次：被打断的代码可能用裸 except 接住了第一次
RETRY_INTERVAL = 0.5
MAX_RETRIES = 6
# 按条件打断时，多久检查一次条件
POLL_INTERVAL = 0.2


class Expired(BaseException):
    """限时到了还没结束。继承 BaseException：学习者代码里的 except Exception 接不住它。"""


class TasksStuck(Exception):
    """测试结束、关闭事件循环时，有任务取消后一直不结束。

    继承 Exception 而不是 BaseException：它在用例的收尾阶段抛出，pytest 收尾时只接 Exception，
    接不住的会让后面的收尾（关服务、删临时目录）都被跳过。
    """


def set_async_exc(thread_id: int, exception: type[BaseException] | None) -> None:
    """在指定线程里抛出异常；exception 为 None 时撤销还没抛出的。线程已经结束时什么都不做。"""
    ctypes.pythonapi.PyThreadState_SetAsyncExc(
        ctypes.c_ulong(thread_id), ctypes.py_object(exception) if exception else ctypes.c_void_p()
    )


_SIGNAL = getattr(signal, "SIGUSR1", None)
# 正在等打断的线程，值是嵌套的层数
_armed: Counter[int] = Counter()
# 信号处理函数要抛出的异常类型，由发信号的一方在发之前写好
_raising: dict[int, type[BaseException]] = {}
_installed = False
_install_lock = threading.Lock()


def _on_signal(signum: int, frame: FrameType | None) -> None:
    # 处理函数装上后不再拆掉：拆掉后才到的信号会按默认动作结束整个进程。没有在等的打断时什么都不做
    thread_id = threading.get_ident()
    if _armed[thread_id] > 0:
        raise _raising.get(thread_id, Expired)


def _can_use_signal() -> bool:
    return (
        os.name == "posix"
        and _SIGNAL is not None
        and threading.current_thread() is threading.main_thread()
    )


def _install_handler() -> bool:
    """装上信号处理函数；已经有别的处理函数时不覆盖，改用另一种方式。"""
    global _installed
    with _install_lock:
        if _installed:
            return True
        assert _SIGNAL is not None
        if signal.getsignal(_SIGNAL) not in (signal.SIG_DFL, None):
            return False
        signal.signal(_SIGNAL, _on_signal)
        _installed = True
        return True


@contextmanager
def _interrupting(
    should_interrupt: Callable[[threading.Event], bool],
    exception: type[BaseException],
    use_signal: bool | None,
) -> Iterator[None]:
    """with 块在当前线程里运行。

    should_interrupt 在另一个线程里运行，阻塞到「该打断了」时返回 True，块已经结束时返回 False。
    打断之后每隔 RETRY_INTERVAL 再打断一次，最多 MAX_RETRIES 次。
    """
    thread_id = threading.get_ident()
    if use_signal is None:
        use_signal = _can_use_signal() and _install_handler()
    elif use_signal:
        use_signal = _install_handler()
    done = threading.Event()
    lock = threading.Lock()

    def interrupt() -> None:
        with lock:
            if done.is_set():
                return
            if use_signal and _SIGNAL is not None and sys.platform != "win32":
                _raising[thread_id] = exception
                signal.pthread_kill(thread_id, _SIGNAL)
            else:
                set_async_exc(thread_id, exception)

    def watch() -> None:
        if not should_interrupt(done):
            return
        for _ in range(MAX_RETRIES):
            interrupt()
            if done.wait(RETRY_INTERVAL):
                return

    if use_signal:
        _armed[thread_id] += 1
    watcher = threading.Thread(target=watch, name="lesson-kit-watchdog", daemon=True)
    watcher.start()
    try:
        yield
    finally:
        # 先解除信号处理函数的抛出，再在锁里标记结束、撤销还没抛出的异常：之后 watch 不会再打断。
        # 刚好在限时那一刻结束时，异常仍可能在这里抛出，调用方按超时处理
        if use_signal:
            _armed[thread_id] -= 1
        with lock:
            done.set()
            if not use_signal:
                set_async_exc(thread_id, None)


@contextmanager
def interrupt_after(seconds: float, *, use_signal: bool | None = None) -> Iterator[None]:
    """with 块在当前线程里运行；超过 seconds 秒还没结束，就在块里抛出 Expired。

    use_signal 只给测试用：强制选某一种打断方式。
    """
    with _interrupting(lambda done: not done.wait(seconds), Expired, use_signal):
        yield


@contextmanager
def interrupt_while(
    stuck: Callable[[], bool], seconds: float, exception: type[BaseException]
) -> Iterator[None]:
    """with 块在当前线程里运行；stuck() 连续 seconds 秒都为真时，在块里抛出 exception。"""

    def should_interrupt(done: threading.Event) -> bool:
        since: float | None = None
        while not done.wait(POLL_INTERVAL):
            if not stuck():
                since = None
                continue
            now = time.monotonic()
            since = since if since is not None else now
            if now - since >= seconds:
                return True
        return False

    with _interrupting(should_interrupt, exception, None):
        yield

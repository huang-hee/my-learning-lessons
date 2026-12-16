"""记下本包启动的子进程和服务，判题结束、被中断时统一收尾，不留下进程。"""

import atexit
import threading
from collections.abc import Callable

# 可重入：收到结束信号时，收尾可能打断正在登记的同一个线程
_lock = threading.RLock()
# 编号 → （正常收尾，被结束时的快速收尾）
_stoppers: dict[int, tuple[Callable[[], None], Callable[[], None]]] = {}
_next_id = 0


def register(stop: Callable[[], None], quick: Callable[[], None] | None = None) -> int:
    """登记收尾函数，返回编号；正常停止后用 unregister 去掉。收尾函数要能重复调用。

    quick 是进程被结束时用的快速收尾：几秒内就会被强制结束，不能等。不给时和 stop 相同。
    """
    global _next_id
    with _lock:
        _next_id += 1
        _stoppers[_next_id] = (stop, quick or stop)
        return _next_id


def unregister(handle: int) -> None:
    with _lock:
        _stoppers.pop(handle, None)


def stop_all(*, quick: bool = False) -> None:
    """按启动的相反顺序收尾；一个出错不影响其他。"""
    with _lock:
        stoppers = [pair[1] if quick else pair[0] for pair in reversed(_stoppers.values())]
        _stoppers.clear()
    for stop in stoppers:
        try:
            stop()
        except Exception:  # 收尾尽力而为，进程已经不在之类的错误不影响其他
            pass


# 不在 pytest 里用（如示例脚本）时，解释器正常退出前也收尾
atexit.register(stop_all)

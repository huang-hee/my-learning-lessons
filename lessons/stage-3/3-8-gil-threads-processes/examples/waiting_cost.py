"""同时等 1000 件事：用 1000 个线程，和用 asyncio 的 1000 个任务，各占多少内存。"""

import asyncio
import sys
import threading
from collections.abc import Callable
from time import perf_counter

COUNT = 1000  # 上限写死


def peak_memory() -> float:
    """本进程到目前为止的内存峰值，单位 MB；Windows 没有 resource 模块。"""
    try:
        import resource
    except ImportError:
        return float("nan")
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return peak / (1024**2 if sys.platform == "darwin" else 1024)


# region threads
def wait_in_threads() -> None:
    release = threading.Event()
    threads = [threading.Thread(target=release.wait) for _ in range(COUNT)]
    for thread in threads:
        thread.start()
    release.set()
    for thread in threads:
        thread.join()


# endregion threads


# region tasks
async def wait_in_tasks() -> None:
    release = asyncio.Event()
    async with asyncio.TaskGroup() as group:
        for _ in range(COUNT):
            group.create_task(release.wait())
        await asyncio.sleep(0)  # 让任务都开始等
        release.set()


# endregion tasks


def report(label: str, run: Callable[[], None]) -> None:
    before, started = peak_memory(), perf_counter()
    run()
    print(f"{label}：多占 {peak_memory() - before:.1f} MB，用时 {perf_counter() - started:.3f} 秒")


if __name__ == "__main__":
    # 峰值只增不减，所以先跑省内存的一方
    report("1000 个 asyncio 任务", lambda: asyncio.run(wait_in_tasks()))
    report("1000 个线程", wait_in_threads)

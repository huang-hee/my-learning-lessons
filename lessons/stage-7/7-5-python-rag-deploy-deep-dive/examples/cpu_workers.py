"""同一段纯 Python 计算，依次做、交给线程、交给进程，各要多久。"""

import os
import sys
import time
from collections.abc import Callable
from concurrent.futures import Executor, ProcessPoolExecutor, ThreadPoolExecutor

JOBS = 4


# region work
def scan(rounds: int = 8_000_000) -> int:
    """数一数有几个能被 7 整除，全程只有 Python 自己的循环。"""
    return sum(1 for number in range(rounds) if number % 7 == 0)


def timed(run: Callable[[], object]) -> float:
    started = time.perf_counter()
    run()
    return time.perf_counter() - started


def in_pool(pool: Executor) -> float:
    with pool:
        list(pool.map(scan, [1] * JOBS))  # 先让工作进程都起来，启动时间不算进去
        return timed(lambda: list(pool.map(scan, [8_000_000] * JOBS)))


# endregion work


def main() -> None:
    enabled = getattr(sys, "_is_gil_enabled", None)
    print(f"GIL 开着：{enabled() if enabled else '3.13 之前的版本，开着'}，{os.cpu_count()} 个核")
    alone = timed(lambda: [scan() for _ in range(JOBS)])
    threads = in_pool(ThreadPoolExecutor(JOBS))
    processes = in_pool(ProcessPoolExecutor(JOBS))
    print(f"依次做 {JOBS} 份：{alone:.2f} 秒")
    print(f"{JOBS} 个线程：{threads:.2f} 秒，是依次做的 {threads / alone:.0%}")
    print(f"{JOBS} 个进程：{processes:.2f} 秒，是依次做的 {processes / alone:.0%}")


if __name__ == "__main__":
    main()

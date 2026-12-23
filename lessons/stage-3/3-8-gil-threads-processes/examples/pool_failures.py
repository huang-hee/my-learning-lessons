"""进程池出故障的四种情形。每一幕都有上限，最长的任务 0.6 秒。"""

import os
from concurrent.futures import Future, ProcessPoolExecutor, ThreadPoolExecutor
from concurrent.futures.process import BrokenProcessPool
from multiprocessing import get_context
from time import perf_counter, sleep


# region work
def double(value: int) -> int:
    if value == 1:
        raise ValueError("第 1 项的数据有问题")
    return value * 2


def crash(value: int) -> int:
    if value == 1:
        os._exit(1)  # 模拟工作进程被系统结束，来不及抛异常
    return value * 2


def nap(seconds: float) -> str:
    sleep(seconds)
    return "睡醒了"


# endregion work


def open_pool() -> ProcessPoolExecutor:
    return ProcessPoolExecutor(max_workers=1, mp_context=get_context("spawn"))


def outcome[T](future: Future[T]) -> str:
    if future.cancelled():
        return "已取消"
    error = future.exception()
    return str(future.result()) if error is None else type(error).__name__


# region item
def one_item_fails() -> None:
    with open_pool() as pool:
        futures = [pool.submit(double, value) for value in range(4)]
        print("  四项：", [outcome(future) for future in futures])
        print("  再提交一项：", outcome(pool.submit(double, 5)))


# endregion item


# region broken
def worker_dies() -> None:
    with open_pool() as pool:
        futures = [pool.submit(crash, value) for value in range(4)]
        print("  四项：", [outcome(future) for future in futures])
        try:
            pool.submit(crash, 5)
        except BrokenProcessPool:
            print("  再提交一项：BrokenProcessPool")


# endregion broken


# region timeout
def stop_waiting() -> None:
    started = perf_counter()
    with ThreadPoolExecutor(max_workers=1) as pool:
        future = pool.submit(nap, 0.6)
        try:
            future.result(timeout=0.2)
        except TimeoutError:
            print(f"  {perf_counter() - started:.1f} 秒：不等了，TimeoutError")
        print(f"  cancel() 返回 {future.cancel()}，running() 是 {future.running()}")
    print(f"  {perf_counter() - started:.1f} 秒：离开 with，任务{future.result()}")


# endregion timeout


# region cancel
def drop_queued() -> None:
    started = perf_counter()
    pool = ThreadPoolExecutor(max_workers=1)
    futures = [pool.submit(nap, 0.4) for _ in range(3)]
    sleep(0.1)  # 第一项已经开始
    pool.shutdown(cancel_futures=True)
    print(f"  {perf_counter() - started:.1f} 秒：", [outcome(future) for future in futures])


# endregion cancel


def main() -> None:
    print("① 一项抛出异常")
    one_item_fails()
    print("② 工作进程中途退出")
    worker_dies()
    print("③ result(timeout=…)")
    stop_waiting()
    print("④ shutdown(cancel_futures=True)")
    drop_queued()


if __name__ == "__main__":
    main()

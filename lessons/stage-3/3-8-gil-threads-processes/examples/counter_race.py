from concurrent.futures import ThreadPoolExecutor
from threading import Barrier, Lock


# region race
def without_lock() -> int:
    total = 0
    both_read = Barrier(2)

    def add_one() -> None:
        nonlocal total
        previous = total
        both_read.wait()  # 两个线程都读完旧值，才允许任意一个写回
        total = previous + 1

    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(add_one) for _ in range(2)]
        for future in futures:
            future.result()
    return total


# endregion race


# region lock
def with_lock() -> int:
    total = 0
    start_together = Barrier(2)
    lock = Lock()

    def add_one() -> None:
        nonlocal total
        start_together.wait()  # 放在锁外，让两人都有机会到达同步点
        with lock:
            previous = total
            total = previous + 1

    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(add_one) for _ in range(2)]
        for future in futures:
            future.result()
    return total


# endregion lock


if __name__ == "__main__":
    print(f"第 1 幕：两次加 1，不加锁，最终为 {without_lock()}")
    print(f"第 2 幕：两次加 1，加锁后，最终为 {with_lock()}")

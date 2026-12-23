"""不加锁的累加：什么时候碰巧不丢，什么时候大量丢失。"""

import sys
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor

# region meters
THREADS = 4
TIMES = 500_000


class PlainMeter:
    total = 0

    def add(self, amount: int) -> None:
        self.total += amount


class ConvertingMeter:
    total = 0

    def add(self, amount: int) -> None:
        self.total = self.total + int(amount)  # 读旧值和写回之间多了一次调用


# endregion meters


# region run
def run(meter: PlainMeter | ConvertingMeter) -> int:
    def add_many() -> None:
        for _ in range(TIMES):
            meter.add(1)

    with ThreadPoolExecutor(max_workers=THREADS) as pool:
        for future in [pool.submit(add_many) for _ in range(THREADS)]:
            future.result()
    return meter.total


# endregion run


def main() -> None:
    makers: list[tuple[str, Callable[[], PlainMeter | ConvertingMeter]]] = [
        ("self.total += amount", PlainMeter),
        ("self.total + int(amount)", ConvertingMeter),
    ]
    print(f"{THREADS} 个线程各加 {TIMES} 次，应为 {THREADS * TIMES}")
    print(f"解释器每 {sys.getswitchinterval()} 秒考虑一次换线程")
    for label, make in makers:
        print(f"{label:<26}", [run(make()) for _ in range(5)])


if __name__ == "__main__":
    main()
